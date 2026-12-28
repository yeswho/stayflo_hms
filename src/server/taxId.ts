import { marketOf, MARKETS, taxIdError } from '@/utils/markets';
import { DomainError } from './errors';

/**
 * Refuses a tax ID that doesn't fit the property's market (Unit 8.1): a 9-digit PAN in Nepal, a GSTIN in
 * India, 3–20 letters, digits and dashes elsewhere. Inputs only normalize it, since the market comes from
 * the property, not the form. `field` names it in the error, for the form to show it there.
 */
export function checkTaxId(country: string, field: string, value: string | null): void {
  const problem = value === null ? null : taxIdError(MARKETS[marketOf(country)].taxId, value);
  if (problem) {
    throw new DomainError('VALIDATION_ERROR', 'This tax ID does not fit the property\'s country.', { fieldErrors: { [field]: [problem] } });
  }
}
