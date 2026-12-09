'use client';

import type { PropertyRef, RatePlanActions, RatePlanRow } from './types';
import { useRouter } from '@/libs/I18nNavigation';
import { RatePlansWorkspace } from './RatePlansWorkspace';

/** The rate plans workspace, reloading the server data after each change. */
export function RatePlansManager(props: { property: PropertyRef; plans: RatePlanRow[]; currency: string; actions?: RatePlanActions }) {
  const router = useRouter();
  return <RatePlansWorkspace {...props} onChanged={() => router.refresh()} />;
}
