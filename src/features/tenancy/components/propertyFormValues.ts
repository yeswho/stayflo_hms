import type { FiscalCalendar } from '@/utils/fiscal-year';
import { DEFAULT_COUNTRY, MARKETS } from '@/utils/markets';

/** Form state shared by the property create and settings forms. Strings throughout: '' means empty. */
export type PropertyFormValues = {
  name: string;
  slug: string;
  /** ISO 3166-1 alpha-2; picks the defaults below and the tax ID format (Unit 8.1). Fixed after creation. */
  country: string;
  currency: string;
  timezone: string;
  fiscalCalendar: FiscalCalendar;
  checkinTime: string;
  checkoutTime: string;
  nightAuditTime: string;
  taxId: string;
  address: { line1: string; city: string; district: string; province: string; postalCode: string };
};

const start = MARKETS.NP;

export const NEW_PROPERTY_DEFAULTS: PropertyFormValues = {
  name: '',
  slug: '',
  country: DEFAULT_COUNTRY,
  currency: start.currency!,
  timezone: start.timezone!,
  fiscalCalendar: start.fiscalCalendar,
  checkinTime: '14:00',
  checkoutTime: '12:00',
  nightAuditTime: '',
  taxId: '',
  address: { line1: '', city: '', district: '', province: '', postalCode: '' },
};
