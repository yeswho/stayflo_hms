'use client';

import type { AttendeeView } from '../queries';
import type { PropertyAction, PropertyRef } from './types';
import { Plus, Trash2, Upload } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useRef, useState, useTransition } from 'react';
import { useActionForm } from '@/components/form/useActionForm';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetFooter, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { MAX_ATTENDEE_FILE_BYTES, MAX_ATTENDEES, SaveAttendeesInput } from '../model';

type Draft = { name: string; organisation: string; phone: string; email: string };
const blank: Draft = { name: '', organisation: '', phone: '', email: '' };
const draftOf = (a: AttendeeView): Draft => ({ name: a.name, organisation: a.organisation ?? '', phone: a.phone ?? '', email: a.email ?? '' });

/** The file as base64, read in the browser: the action reads the sheet. */
async function base64Of(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/**
 * The event's guest list (Unit 14.4, FR-27.4): optional, printed as the attendance sheet. Typed in the side
 * sheet (a save replaces the list) or added from a CSV or Excel file with a heading row (Name, Organisation,
 * Phone, Email; a file without headings is read in that order).
 */
export function AttendeesSection(props: {
  property: PropertyRef;
  eventId: string;
  attendees: AttendeeView[];
  actions: { save: PropertyAction; import: PropertyAction } | null;
}) {
  const t = useTranslations('Events');
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [uploading, start] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  const upload = (file: File) => {
    setError(null);
    setNotice('');
    const format = /\.xlsx$/i.test(file.name) ? 'xlsx' : /\.(?:csv|txt|tsv)$/i.test(file.name) ? 'csv' : null;
    if (!format) {
      setError(t('error_attendee_file_type'));
      return;
    }
    if (file.size > MAX_ATTENDEE_FILE_BYTES) {
      setError(t('error_attendee_file_large'));
      return;
    }
    start(async () => {
      const result = await props.actions!.import({ ...props.property, idempotencyKey: crypto.randomUUID(), input: { eventId: props.eventId, fileName: file.name, format, data: await base64Of(file) } });
      if (result.ok) {
        setNotice(t('notice_attendees_added', { count: (result.data as { added: number }).added }));
        router.refresh();
        return;
      }
      const f = result.error.fieldErrors ?? {};
      const code = f.file?.[0];
      setError(code === 'invalid_rows'
        ? t('error_attendee_rows', { count: Number(f.count?.[0] ?? 0), rows: (f.rows ?? []).join(', ') })
        : code === 'too_many'
          ? t('error_attendee_too_many', { limit: MAX_ATTENDEES, room: Number(f.room?.[0] ?? MAX_ATTENDEES) })
          : code === 'empty'
            ? t('error_attendee_empty')
            : code === 'too_large'
              ? t('error_attendee_file_large')
              : code ? t('error_attendee_unreadable') : t('error_status'));
    });
  };

  return (
    <section aria-labelledby="event-attendees" className="mb-10 space-y-3">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h2 id="event-attendees" className="text-base font-semibold">
            {t('attendees_title')}
            {props.attendees.length > 0 && (
              <span className="ml-2 num font-normal text-muted-foreground">
                {props.attendees.length}
              </span>
            )}
          </h2>
          <p className="text-sm text-muted-foreground">{t('attendees_hint')}</p>
        </div>
        {props.actions && (
          <div className="flex flex-wrap gap-2">
            <Button type="button" variant="outline" size="sm" onClick={() => setOpen(true)}>
              {props.attendees.length > 0 ? t('attendees_edit') : t('attendees_type')}
            </Button>
            <Button type="button" variant="outline" size="sm" pending={uploading} onClick={() => fileRef.current?.click()}>
              <Upload aria-hidden="true" />
              {t('attendees_upload')}
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.txt,.tsv,.xlsx,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              className="sr-only"
              tabIndex={-1}
              aria-label={t('attendees_upload')}
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = '';
                if (file) {
                  upload(file);
                }
              }}
            />
          </div>
        )}
      </div>
      <p role="status" className={notice && !error ? 'text-sm' : 'sr-only'}>{error ? '' : notice}</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}

      {props.attendees.length > 0 && (
        <div className="max-h-96 overflow-auto rounded-md border bg-card">
          <table className="w-full text-sm">
            <caption className="sr-only">{t('attendees_title')}</caption>
            <thead className="sticky top-0 border-b bg-card">
              <tr className="text-left text-xs text-muted-foreground">
                <th
                  scope="col"
                  className="w-12 px-3 py-2 text-right font-medium"
                >
                  #
                </th>
                <th scope="col" className="px-3 py-2 font-medium">{t('attendee_name')}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t('attendee_organisation')}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t('attendee_phone')}</th>
                <th scope="col" className="px-3 py-2 font-medium">{t('attendee_email')}</th>
              </tr>
            </thead>
            <tbody>
              {props.attendees.map((a, i) => (
                <tr
                  // eslint-disable-next-line react/no-array-index-key -- the list is replaced whole; its order is its key
                  key={i}
                  className="
                    border-b
                    last:border-0
                  "
                >
                  <td className="
                    px-3 py-1.5 text-right num text-muted-foreground
                  "
                  >
                    {i + 1}
                  </td>
                  <td className="px-3 py-1.5">{a.name}</td>
                  <td className="px-3 py-1.5 text-muted-foreground">{a.organisation}</td>
                  <td className="px-3 py-1.5 num text-muted-foreground">{a.phone}</td>
                  <td className="px-3 py-1.5 text-muted-foreground">{a.email}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {props.actions && (
        <Sheet open={open} onOpenChange={setOpen}>
          <SheetContent className="
            w-full gap-0
            sm:max-w-3xl
          "
          >
            {open && (
              <AttendeesForm
                eventId={props.eventId}
                attendees={props.attendees}
                save={input => props.actions!.save({ ...props.property, idempotencyKey: crypto.randomUUID(), input })}
                onDone={(count) => {
                  setOpen(false);
                  setError(null);
                  setNotice(t('notice_attendees_saved', { count }));
                  router.refresh();
                }}
              />
            )}
          </SheetContent>
        </Sheet>
      )}
    </section>
  );
}

function AttendeesForm(props: { eventId: string; attendees: AttendeeView[]; save: (input: object) => ReturnType<PropertyAction>; onDone: (count: number) => void }) {
  const t = useTranslations('Events');
  const [rows, setRows] = useState<Draft[]>(() => (props.attendees.length > 0 ? props.attendees.map(draftOf) : [blank]));
  const form = useActionForm(SaveAttendeesInput, input => props.save(input), result => props.onDone((result.data as { attendees: number }).attendees), {
    explain: (field) => {
      const leaf = field.split('.').at(-1);
      return leaf === 'name' ? t('error_attendee_name') : leaf === 'email' ? t('error_attendee_email') : leaf ? t('error_attendee_long') : undefined;
    },
  });
  const set = (i: number, patch: Partial<Draft>) => setRows(rows.map((r, k) => (k === i ? { ...r, ...patch } : r)));
  const focusRow = (i: number) => requestAnimationFrame(() => document.getElementById(`a-${i}-name`)?.focus());
  const kept = rows.filter(r => Object.values(r).some(v => v.trim() !== ''));

  return (
    <form
      noValidate
      className="flex min-h-full flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        form.submit({ eventId: props.eventId, attendees: kept });
      }}
    >
      <SheetHeader className="px-5 pt-5 pb-4">
        <SheetTitle>{t('attendees_sheet_title')}</SheetTitle>
        <SheetDescription>{t('attendees_sheet_description', { limit: MAX_ATTENDEES })}</SheetDescription>
      </SheetHeader>
      <div className="flex-1 overflow-y-auto px-5 pb-5">
        <table className="w-full text-sm">
          <caption className="sr-only">{t('attendees_title')}</caption>
          <thead>
            <tr className="text-left text-xs text-muted-foreground">
              <th scope="col" className="w-8 pb-1 font-medium">
                <span className="sr-only">
                  #
                </span>
              </th>
              <th scope="col" className="pb-1 font-medium">{t('attendee_name')}</th>
              <th scope="col" className="pb-1 font-medium">{t('attendee_organisation')}</th>
              <th scope="col" className="pb-1 font-medium">{t('attendee_phone')}</th>
              <th scope="col" className="pb-1 font-medium">{t('attendee_email')}</th>
              <th scope="col" className="pb-1"><span className="sr-only">{t('column_actions')}</span></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              const bad = (leaf: keyof Draft) => {
                const index = kept.indexOf(row);
                return index >= 0 && form.fieldErrors[`attendees.${index}.${leaf}`] ? true : undefined;
              };
              return (
                // eslint-disable-next-line react/no-array-index-key -- rows have no identity until saved
                <tr key={i}>
                  <td className="
                    pr-2 text-right num text-xs text-muted-foreground
                  "
                  >
                    {i + 1}
                  </td>
                  {(['name', 'organisation', 'phone', 'email'] as const).map(leaf => (
                    <td key={leaf} className="py-1 pr-2">
                      <Label htmlFor={`a-${i}-${leaf}`} className="sr-only">{`${t(`attendee_${leaf}`)} ${i + 1}`}</Label>
                      <Input
                        id={`a-${i}-${leaf}`}
                        className={leaf === 'phone' ? 'num' : undefined}
                        type={leaf === 'email' ? 'email' : leaf === 'phone' ? 'tel' : 'text'}
                        maxLength={leaf === 'email' ? 254 : leaf === 'phone' ? 40 : 120}
                        value={row[leaf]}
                        aria-invalid={bad(leaf)}
                        onChange={event => set(i, { [leaf]: event.target.value })}
                        onKeyDown={(event) => {
                          if (event.key === 'Enter' && leaf === 'email' && i === rows.length - 1 && rows.length < MAX_ATTENDEES) {
                            event.preventDefault();
                            setRows([...rows, blank]);
                            focusRow(rows.length);
                          }
                        }}
                      />
                    </td>
                  ))}
                  <td className="py-1">
                    <Button
                      type="button"
                      variant="ghost"
                      size="icon"
                      aria-label={t('attendee_remove', { n: i + 1 })}
                      onClick={() => setRows(rows.length === 1 ? [blank] : rows.filter((_, k) => k !== i))}
                    >
                      <Trash2 aria-hidden="true" />
                    </Button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {rows.length < MAX_ATTENDEES && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="mt-3"
            onClick={() => {
              setRows([...rows, blank]);
              focusRow(rows.length);
            }}
          >
            <Plus aria-hidden="true" />
            {t('attendee_add')}
          </Button>
        )}
      </div>
      <SheetFooter className="border-t px-5 py-4">
        {form.message && <p role="alert" className="text-sm text-destructive">{form.message}</p>}
        <Button type="submit" pending={form.pending}>{t('attendees_save', { count: kept.length })}</Button>
      </SheetFooter>
    </form>
  );
}
