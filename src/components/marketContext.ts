import { createContext } from 'react';
import { DEFAULT_COUNTRY } from '@/utils/markets';

/**
 * The open property's country for client components on its pages (Unit 8.1), so labels such as PAN or
 * GSTIN follow the market without every page passing it down. Group pages and tests without a provider
 * read the default country.
 */
export const MarketContext = createContext<string>(DEFAULT_COUNTRY);
