'use client';

import type { ActionCall, ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Link, useRouter } from '@/libs/I18nNavigation';

export type TaxRow = { code: string; name: string; rate: string; inclusive: boolean; order: number };

/**
 * The taxes review, the last step: the Nepal defaults the property was created with (FR-1.3), in the order
 * they apply. Confirming finishes the setup; changes are made on the accounting page.
 */
export function TaxesStep(props: {
  property: { propertySlug: string; propertyId: string };
  taxes: TaxRow[];
  accountingHref: string;
  /** Null once confirmed: the review is shown read-only. */
  completeSetup: ((call: ActionCall<'property'>) => Promise<ActionResult<unknown>>) | null;
  next: string;
}) {
  const t = useTranslations('SetupPage');
  const tForms = useTranslations('Forms');
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // As in BaseRateStep: the button goes by the saved flag, not by the transition still loading the next page
  const [saved, setSaved] = useState(false);

  return (
    <div className="space-y-6">
      {props.taxes.length > 0
        ? (
            <table className="w-full text-sm">
              <caption className="sr-only">{t('step_taxes')}</caption>
              <thead>
                <tr className="border-b text-left text-xs text-muted-foreground">
                  <th scope="col" className="py-2 pr-4 font-medium">{t('tax_order')}</th>
                  <th scope="col" className="py-2 pr-4 font-medium">{t('tax_code')}</th>
                  <th scope="col" className="py-2 pr-4 font-medium">{t('tax_name')}</th>
                  <th scope="col" className="py-2 text-right font-medium">{t('tax_rate')}</th>
                </tr>
              </thead>
              <tbody>
                {props.taxes.map(tax => (
                  <tr
                    key={tax.code}
                    className="
                      border-b
                      last:border-0
                    "
                  >
                    <td className="py-2 pr-4 num">{tax.order}</td>
                    <td className="py-2 pr-4 num">{tax.code}</td>
                    <td className="py-2 pr-4">
                      {tax.name}
                      {tax.inclusive && (
                        <span className="ml-2 text-xs text-muted-foreground">
                          {t('tax_included')}
                        </span>
                      )}
                    </td>
                    <td className="py-2 text-right num">{tax.rate}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )
        : <p className="text-sm">{t('taxes_none')}</p>}
      <p className="text-sm text-muted-foreground">
        {t.rich('taxes_change', { link: chunks => (
          <Link
            className="
              underline underline-offset-4
              hover:text-foreground
            "
            href={props.accountingHref}
          >
            {chunks}
          </Link>
        ) })}
      </p>

      {props.completeSetup && (
        <div className="flex items-center gap-3 border-t pt-5">
          <Button
            pending={pending && !saved}
            disabled={saved}
            onClick={() => start(async () => {
              setError(null);
              const result = await props.completeSetup!({ ...props.property, input: {} });
              if (result.ok) {
                setSaved(true);
                router.push(props.next);
              } else {
                setError(result.error.code === 'CONFLICT' ? t('error_steps_open') : result.error.code === 'FORBIDDEN' ? tForms('error_forbidden') : tForms('error_generic'));
              }
            })}
          >
            {t('confirm_taxes')}
          </Button>
          {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
          {saved && (
            <p role="status" className="text-sm text-muted-foreground">
              {t.rich('saved_next', { link: chunks => (
                <Link
                  className="
                    underline underline-offset-4
                    hover:text-foreground
                  "
                  href={props.next}
                >
                  {chunks}
                </Link>
              ) })}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
