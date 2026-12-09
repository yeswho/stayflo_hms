/** Form state shared by the property create and settings forms. Strings throughout: '' means empty. */
export type PropertyFormValues = {
  name: string;
  slug: string;
  currency: string;
  timezone: string;
  fiscalCalendar: 'nepal' | 'gregorian';
  checkinTime: string;
  checkoutTime: string;
  nightAuditTime: string;
  vatPan: string;
  address: { line1: string; city: string; district: string; province: string; postalCode: string };
};

export const NEW_PROPERTY_DEFAULTS: PropertyFormValues = {
  name: '',
  slug: '',
  currency: 'NPR',
  timezone: 'Asia/Kathmandu',
  fiscalCalendar: 'nepal',
  checkinTime: '14:00',
  checkoutTime: '12:00',
  nightAuditTime: '',
  vatPan: '',
  address: { line1: '', city: '', district: '', province: '', postalCode: '' },
};
