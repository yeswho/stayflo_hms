import type { useTranslations } from 'next-intl';

type Translate = ReturnType<typeof useTranslations<'Payables'>>;

/** A refusal about the bill itself (it changed since the page loaded): said at the foot of the sheet. */
export function billMessage(reasons: string[] | undefined, t: Translate) {
  const reason = reasons?.[0];
  if (reason === 'over_balance') {
    // Its stock was issued or moved since (Unit 15.4): the store holds less than the bill brought in
    return t('error_bill_stock_used', { held: reasons?.[1] ?? '0' });
  }
  return reason === 'cancelled' ? t('error_bill_cancelled') : reason === 'settled' ? t('error_bill_settled') : reason === 'not_found' ? t('error_bill_gone') : undefined;
}

/** The chart of accounts lacks an account this needs (renamed or removed): names the code to restore. */
export function accountsMessage(reasons: string[] | undefined, t: Translate) {
  const [reason, detail = ''] = reasons ?? [];
  return reason === 'not_set_up' ? t('error_accounts_missing', { code: detail }) : reason === 'unmapped' ? t('error_method_unmapped') : undefined;
}
