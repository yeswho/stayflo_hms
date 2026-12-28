'use client';

import type { TaxIdKind } from '@/utils/markets';
import { use } from 'react';
import { MarketContext } from '@/components/marketContext';
import { marketOf, MARKETS } from '@/utils/markets';

/** What the open property's tax registration number is called: PAN, GSTIN or a tax ID (Unit 8.1). */
export function useTaxIdKind(): TaxIdKind {
  return MARKETS[marketOf(use(MarketContext))].taxId;
}
