import type { CancellationPolicy } from '@/features/rates';

// The cancellation policy in one sentence for the guest (Unit 10.3), from what the server worked out: until
// when cancelling is free, and what it costs after.

type T = (key: 'policy_non_refundable' | 'policy_free_until' | 'policy_fee_now', values?: Record<string, string>) => string;

export function policySentence(t: T, input: { policy: CancellationPolicy; freeUntil: string | null; fee: string; language: 'en' | 'ne'; timeZone: string }) {
  if (input.policy.type === 'non_refundable') {
    return t('policy_non_refundable');
  }
  if (input.freeUntil) {
    const date = new Intl.DateTimeFormat(input.language === 'ne' ? 'ne-NP' : 'en-GB', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: input.timeZone }).format(new Date(input.freeUntil));
    return t('policy_free_until', { date, fee: input.fee });
  }
  return t('policy_fee_now', { fee: input.fee });
}
