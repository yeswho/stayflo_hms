import type { PaymentView } from '../queries';
import { useTranslations } from 'next-intl';

/** A payment method in words. */
export function useMethodLabel() {
  const t = useTranslations('Folio');
  return (method: PaymentView['method']) => ({
    cash: t('method_cash'),
    card_terminal: t('method_card_terminal'),
    bank: t('method_bank'),
    khalti: t('method_khalti'),
    fonepay: t('method_fonepay'),
    other: t('method_other'),
    stripe: t('method_stripe'),
    razorpay: t('method_razorpay'),
  })[method];
}
