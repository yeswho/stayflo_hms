import type { PropertyAddress } from './schema';
import * as z from 'zod';
import { PROPERTY_SLUG_PATTERN, RESERVED_PROPERTY_SLUGS } from '@/libs/PropertyRouting';
import { PROPERTY_ROLES } from '@/server/rbac';
import { isValidTimeZone } from '@/utils/BusinessDate';
import { FISCAL_CALENDARS } from '@/utils/fiscal-year';
import { isCountryCode, marketOf, MARKETS, normalizeTaxId, taxIdError } from '@/utils/markets';

// Only the fields the mirror needs from Clerk's webhook payloads. Unknown fields are ignored.
// Timestamps are Clerk's epoch milliseconds.

const clerkOrganization = z.object({
  id: z.string().min(1),
  name: z.string(),
  slug: z.string().nullish(),
  created_at: z.number(),
  updated_at: z.number(),
});

const clerkMembership = z.object({
  id: z.string().min(1),
  role: z.string().min(1),
  created_at: z.number(),
  updated_at: z.number(),
  organization: clerkOrganization,
  public_user_data: z.object({
    user_id: z.string().min(1),
    first_name: z.string().nullish(),
    last_name: z.string().nullish(),
    identifier: z.string().nullish(),
  }),
});

export const CLERK_ORGANIZATION_EVENTS = ['organization.created', 'organization.updated'] as const;
export const CLERK_MEMBERSHIP_EVENTS = [
  'organizationMembership.created',
  'organizationMembership.updated',
  'organizationMembership.deleted',
] as const;

export const ClerkTenancyEvent = z.discriminatedUnion('type', [
  z.object({ type: z.enum(CLERK_ORGANIZATION_EVENTS), data: clerkOrganization }),
  z.object({ type: z.literal('organization.deleted'), data: z.object({ id: z.string().min(1) }) }),
  z.object({ type: z.enum(CLERK_MEMBERSHIP_EVENTS), data: clerkMembership }),
]);

export type ClerkOrganizationData = z.infer<typeof clerkOrganization>;
export type ClerkMembershipData = z.infer<typeof clerkMembership>;

/** Grant, change or revoke (`role: null`) a user's role on one property. */
export const SetPropertyRoleInput = z.object({
  userId: z.string().min(1),
  propertyId: z.uuid(),
  role: z.enum(PROPERTY_ROLES).nullable(),
});

export type SetPropertyRoleData = z.infer<typeof SetPropertyRoleInput>;

// Property create and settings (PRD FR-1.2). Forms send '' for empty optional fields.
const emptyToNull = (value: unknown) => (typeof value === 'string' && value.trim() === '' ? null : value);
const optionalText = (max: number) => z.preprocess(emptyToNull, z.string().trim().max(max).nullable().default(null));
const clockTime = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/, 'Use HH:MM');

const propertySettingsFields = {
  name: z.string().trim().min(1).max(120),
  timezone: z.string().refine(isValidTimeZone, 'Unknown time zone'),
  fiscalCalendar: z.enum(FISCAL_CALENDARS),
  checkinTime: clockTime,
  checkoutTime: clockTime,
  /** Optional automatic night audit, property-local. Null means manual only. */
  nightAuditTime: z.preprocess(emptyToNull, clockTime.nullable().default(null)),
  /**
   * The tax registration number, normalized (spaces gone, upper case). Its format depends on the
   * property's country (PAN, GSTIN, other: `taxIdError`): checked here on create, by the service on save.
   */
  taxId: z.preprocess(value => (typeof value === 'string' ? normalizeTaxId(value) || null : value), z.string().max(20).nullable().default(null)),
  address: z.object({
    line1: optionalText(200),
    city: optionalText(100),
    district: optionalText(100),
    province: optionalText(100),
    postalCode: optionalText(20),
  }).transform(address => Object.fromEntries(Object.entries(address).filter(([, value]) => value !== null)) as PropertyAddress),
};

/** Editable after creation. Slug and currency are fixed: URLs and ledger amounts depend on them. */
export const PropertySettingsInput = z.object(propertySettingsFields);
export type PropertySettingsData = z.infer<typeof PropertySettingsInput>;

export const CreatePropertyInput = z.object({
  ...propertySettingsFields,
  slug: z
    .string()
    .trim()
    .min(2)
    .max(48)
    .regex(PROPERTY_SLUG_PATTERN, 'Use lowercase letters, numbers and single hyphens')
    .refine(slug => !RESERVED_PROPERTY_SLUGS.has(slug), 'This address is reserved'),
  /** ISO 3166-1 alpha-2. Fixed after creation, like the currency: it picked the taxes the property was seeded with. */
  country: z.string().refine(isCountryCode, 'Unknown country'),
  currency: z.string().regex(/^[A-Z]{3}$/),
}).superRefine((input, issue) => {
  const error = input.taxId === null ? null : taxIdError(MARKETS[marketOf(input.country)].taxId, input.taxId);
  if (error) {
    issue.addIssue({ code: 'custom', path: ['taxId'], message: error });
  }
});
export type CreatePropertyData = z.infer<typeof CreatePropertyInput>;

export const SetPropertyActiveInput = z.object({
  propertyId: z.uuid(),
  active: z.boolean(),
});
export type SetPropertyActiveData = z.infer<typeof SetPropertyActiveInput>;
