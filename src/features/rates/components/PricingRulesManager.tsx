'use client';

import type { PricingRulesData } from '../queries';
import type { PricingRuleActions } from './PricingRules';
import type { PropertyRef } from './types';
import { useRouter } from '@/libs/I18nNavigation';
import { PricingRules } from './PricingRules';

/** The pricing rules workspace, reloading the server data after each change. */
export function PricingRulesManager(props: {
  data: PricingRulesData;
  property: PropertyRef;
  currency: string;
  actions: PricingRuleActions | null;
  preview: Parameters<typeof PricingRules>[0]['preview'];
}) {
  const router = useRouter();
  return <PricingRules {...props} onChanged={() => router.refresh()} />;
}
