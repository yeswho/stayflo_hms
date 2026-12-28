'use client';

import type { GuestActions, GuestLookup, GuestRow } from './types';
import { Users } from 'lucide-react';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';
import { EmptyState } from '@/components/EmptyState';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Link, useRouter } from '@/libs/I18nNavigation';
import { formatAd } from '@/utils/nepali-date';
import { formatPhone } from '../model';
import { GuestForm } from './GuestForm';
import { GuestPicker } from './GuestPicker';

const PATH = '/dashboard/guests';

/**
 * Guests list (FR-5.2): the picker doubles as the search box (suggestions as you type, Enter searches the
 * table), and New guest opens the side sheet. The search and page live in the URL.
 */
export function GuestsWorkspace(props: {
  rows: GuestRow[];
  /** The group's single country, for local phone numbers on the form; null when properties differ. */
  phoneCountry: string | null;
  query: string;
  page: number;
  hasMore: boolean;
  canSeePii: boolean;
  lookup: GuestLookup;
  actions?: GuestActions;
}) {
  const t = useTranslations('Guests');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const [creating, setCreating] = useState(false);
  const [submissionKey, setSubmissionKey] = useState('');
  let names: Intl.DisplayNames | undefined;
  try {
    names = new Intl.DisplayNames([locale, 'en'], { type: 'region' });
  } catch {}
  const pageHref = (page: number) => ({ pathname: PATH, query: { ...(props.query && { q: props.query }), ...(page > 1 && { page: String(page) }) } });
  const { actions } = props;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <GuestPicker
          // A new URL search resets the box to it
          key={props.query}
          id="guest-search"
          label={t('search_label')}
          className="w-full max-w-md"
          defaultQuery={props.query}
          lookup={props.lookup}
          onSelect={guest => router.push(`${PATH}/${guest.id}`)}
          onSearchAll={q => router.push({ pathname: PATH, query: q ? { q } : {} })}
        />
        {actions && (
          <Button
            onClick={() => {
              setSubmissionKey(crypto.randomUUID());
              setCreating(true);
            }}
          >
            {t('new_guest')}
          </Button>
        )}
      </div>

      <p role="status" className="text-sm text-muted-foreground">
        {props.query ? t('results_for', { query: props.query }) : t('newest_first')}
      </p>

      {props.rows.length === 0
        ? (
            <EmptyState icon={Users} title={props.query ? t('empty_search_title') : t('empty_title')} description={props.query ? t('empty_search_body') : t('empty_body')} />
          )
        : (
            <div className="overflow-x-auto rounded-md border bg-card">
              <table className="w-full text-sm">
                <caption className="sr-only">{t('table_caption')}</caption>
                <thead className="
                  border-b bg-muted/40 text-xs text-muted-foreground
                "
                >
                  <tr>
                    <th scope="col" className="px-3 py-2 text-left font-medium">{t('column_name')}</th>
                    <th scope="col" className="px-3 py-2 text-left font-medium">{t('column_phone')}</th>
                    <th
                      scope="col"
                      className="
                        px-3 py-2 text-left font-medium
                        max-md:hidden
                      "
                    >
                      {t('column_email')}
                    </th>
                    <th
                      scope="col"
                      className="
                        px-3 py-2 text-left font-medium
                        max-lg:hidden
                      "
                    >
                      {t('column_nationality')}
                    </th>
                    <th
                      scope="col"
                      className="
                        px-3 py-2 text-left font-medium
                        max-lg:hidden
                      "
                    >
                      {t('column_company')}
                    </th>
                    <th
                      scope="col"
                      className="
                        px-3 py-2 text-right font-medium
                        max-md:hidden
                      "
                    >
                      {t('column_added')}
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {props.rows.map(guest => (
                    <tr
                      key={guest.id}
                      className="
                        border-b
                        last:border-0
                        hover:bg-muted/40
                      "
                    >
                      <th
                        scope="row"
                        className="px-3 py-2 text-left font-normal"
                      >
                        <Link
                          href={`${PATH}/${guest.id}`}
                          className="
                            font-medium underline-offset-4
                            hover:underline
                          "
                        >
                          {guest.lastName ? `${guest.lastName}, ${guest.firstName}` : guest.firstName}
                        </Link>
                        {guest.vip && <span className="ml-2 text-xs font-medium">{t('vip')}</span>}
                      </th>
                      <td className="px-3 py-2 num whitespace-nowrap">
                        {guest.phone
                          ? formatPhone(guest.phone)
                          : (
                              <span className="text-muted-foreground">
                                –
                              </span>
                            )}
                      </td>
                      <td className="
                        px-3 py-2
                        max-md:hidden
                      "
                      >
                        {guest.email ?? (
                          <span className="text-muted-foreground">
                            –
                          </span>
                        )}
                      </td>
                      <td className="
                        px-3 py-2
                        max-lg:hidden
                      "
                      >
                        {guest.nationality
                          ? (names?.of(guest.nationality) ?? guest.nationality)
                          : (
                              <span className="text-muted-foreground">
                                –
                              </span>
                            )}
                      </td>
                      <td className="
                        px-3 py-2
                        max-lg:hidden
                      "
                      >
                        {guest.company ?? (
                          <span className="text-muted-foreground">
                            –
                          </span>
                        )}
                      </td>
                      <td className="
                        px-3 py-2 text-right num whitespace-nowrap
                        text-muted-foreground
                        max-md:hidden
                      "
                      >
                        <time dateTime={guest.createdAt}>{formatAd(guest.createdAt.slice(0, 10), locale)}</time>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

      {(props.page > 1 || props.hasMore) && (
        <nav aria-label={t('pages_label')} className="flex gap-2">
          {props.page > 1
            ? <Button asChild size="sm" variant="outline"><Link href={pageHref(props.page - 1)}>{t('previous')}</Link></Button>
            : <Button size="sm" variant="outline" disabled>{t('previous')}</Button>}
          {props.hasMore
            ? <Button asChild size="sm" variant="outline"><Link href={pageHref(props.page + 1)}>{t('next')}</Link></Button>
            : <Button size="sm" variant="outline" disabled>{t('next')}</Button>}
        </nav>
      )}

      {actions && (
        <Sheet open={creating} onOpenChange={setCreating}>
          <SheetContent className="
            w-full gap-0
            sm:max-w-md
          "
          >
            <SheetHeader className="px-5 pt-5 pb-4">
              <SheetTitle>{t('new_guest')}</SheetTitle>
              <SheetDescription>{t('sheet_create_description')}</SheetDescription>
            </SheetHeader>
            {creating && (
              <GuestForm
                canSeePii={props.canSeePii}
                submit={actions.createGuest}
                reveal={actions.revealGuestPii}
                idScans={actions.idScans}
                submissionKey={submissionKey}
                phoneCountry={props.phoneCountry}
                onSaved={({ id }) => {
                  setCreating(false);
                  router.push(`${PATH}/${id}`);
                }}
              />
            )}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
