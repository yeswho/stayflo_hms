'use client';

import { MarketContext } from './marketContext';

/** Gives the property's pages its country (`useTaxIdKind`). */
export function MarketProvider(props: { country: string; children: React.ReactNode }) {
  return <MarketContext value={props.country}>{props.children}</MarketContext>;
}
