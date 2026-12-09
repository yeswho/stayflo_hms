import { getTranslations, setRequestLocale } from 'next-intl/server';
import { notFound } from 'next/navigation';

// Where a guest lands after paying through a gateway (Unit 4.5). Public, no account, nothing about the
// stay: just what happened and what to do next. The hotel's own screen shows the payment too.

const STATUSES = ['succeeded', 'pending', 'failed', 'expired'] as const;

export async function generateMetadata(props: { params: Promise<{ locale: string }> }) {
  const { locale } = await props.params;
  const t = await getTranslations({ locale, namespace: 'PaymentResult' });
  return { title: t('meta_title'), robots: { index: false } };
}

export default async function PaymentResultPage(props: { params: Promise<{ locale: string; status: string }> }) {
  const { locale, status } = await props.params;
  setRequestLocale(locale);
  if (!(STATUSES as readonly string[]).includes(status)) {
    notFound();
  }
  const t = await getTranslations({ locale, namespace: 'PaymentResult' });
  const shown = status as (typeof STATUSES)[number];
  const copy = {
    succeeded: { title: t('succeeded_title'), body: t('succeeded_body') },
    pending: { title: t('pending_title'), body: t('pending_body') },
    failed: { title: t('failed_title'), body: t('failed_body') },
    expired: { title: t('expired_title'), body: t('expired_body') },
  }[shown];

  return (
    <main className="
      flex min-h-dvh items-center justify-center bg-background px-6 py-12
    "
    >
      <section
        aria-labelledby="payment-result"
        className="w-full max-w-sm space-y-2 rounded-lg border bg-card p-6"
      >
        <h1 id="payment-result" className="text-lg font-semibold">{copy.title}</h1>
        <p className="text-sm text-muted-foreground">{copy.body}</p>
      </section>
    </main>
  );
}
