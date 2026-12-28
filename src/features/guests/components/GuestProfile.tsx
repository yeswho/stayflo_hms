'use client';

import type { GuestActions, GuestDetail } from './types';
import { useLocale, useTranslations } from 'next-intl';
import { useState, useTransition } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useRouter } from '@/libs/I18nNavigation';
import { formatAd } from '@/utils/nepali-date';
import { formatPhone } from '../model';
import { GuestForm } from './GuestForm';

function Row(props: { label: string; children: React.ReactNode }) {
  return (
    <div className="
      grid grid-cols-[10rem_1fr] gap-3 border-b px-4 py-2.5 text-sm
      last:border-0
      max-sm:grid-cols-1 max-sm:gap-0.5
    "
    >
      <dt className="text-muted-foreground">{props.label}</dt>
      <dd>{props.children}</dd>
    </div>
  );
}

function ProfileSection(props: { id: string; title: string; action?: React.ReactNode; children: React.ReactNode }) {
  return (
    <section aria-labelledby={props.id} className="space-y-2">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h2 id={props.id} className="text-sm font-medium">{props.title}</h2>
        {props.action}
      </div>
      <dl className="rounded-md border bg-card">{props.children}</dl>
    </section>
  );
}

type Pii = { idDocNumber: string | null; passportNo: string | null; visaNo: string | null };

/**
 * A guest's profile (FR-5.1, FR-5.3). ID, passport and visa numbers say only "On file" until a user with
 * `guest.pii.read` presses Show, which goes through the audited reveal action; without the permission
 * they read "Hidden". The route passes the stay history (`stays`), which the reservations feature renders.
 */
export function GuestProfile(props: { guest: GuestDetail; phoneCountry: string | null; actions?: GuestActions; revealPii?: GuestActions['revealGuestPii']; stays?: React.ReactNode }) {
  const t = useTranslations('Guests');
  const locale = useLocale() === 'ne' ? 'ne' : 'en';
  const router = useRouter();
  const { guest, actions } = props;
  const [editing, setEditing] = useState(false);
  const [submissionKey, setSubmissionKey] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [pii, setPii] = useState<Pii | null>(null);
  const [revealError, setRevealError] = useState<string | null>(null);
  const [revealing, startReveal] = useTransition();
  let countryName = guest.nationality;
  try {
    countryName = guest.nationality && (new Intl.DisplayNames([locale, 'en'], { type: 'region' }).of(guest.nationality) ?? guest.nationality);
  } catch {}
  const docLabels: Record<string, string> = {
    citizenship: t('doc_citizenship'),
    passport: t('doc_passport'),
    driving_licence: t('doc_driving_licence'),
    national_id: t('doc_national_id'),
    voter_id: t('doc_voter_id'),
    other: t('doc_other'),
  };
  const none = <span className="text-muted-foreground">–</span>;
  const address = [guest.address.line, guest.address.city, guest.address.country].filter(Boolean).join(', ');

  const reveal = () => {
    if (!props.revealPii) {
      return;
    }
    setRevealError(null);
    startReveal(async () => {
      const result = await props.revealPii!({ input: { id: guest.id } });
      if (result.ok) {
        setPii(result.data as Pii);
      } else {
        setRevealError(t('error_reveal'));
      }
    });
  };
  const piiValue = (field: keyof Pii) => {
    if (!guest.piiOnFile[field]) {
      return none;
    }
    if (pii) {
      return <span className="num">{pii[field] ?? '–'}</span>;
    }
    return <span className="text-muted-foreground">{guest.canSeePii ? t('pii_on_file') : t('pii_hidden')}</span>;
  };
  const anyPii = guest.piiOnFile.idDocNumber || guest.piiOnFile.passportNo || guest.piiOnFile.visaNo;

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {guest.vip && <span className="mr-3 font-medium text-foreground">{t('vip')}</span>}
          {t('added_on', { date: formatAd(guest.createdAt.slice(0, 10), locale) })}
        </p>
        {actions && (
          <Button
            onClick={() => {
              setNotice(null);
              setSubmissionKey(crypto.randomUUID());
              setEditing(true);
            }}
          >
            {t('edit')}
          </Button>
        )}
      </div>
      <p role="status" className={notice ? 'text-sm' : 'sr-only'}>{notice}</p>

      <div className="
        grid gap-8
        lg:grid-cols-2
      "
      >
        <ProfileSection id="g-contact" title={t('section_contact')}>
          <Row label={t('field_phone')}>{guest.phone ? <span className="num">{formatPhone(guest.phone)}</span> : none}</Row>
          <Row label={t('field_email')}>{guest.email ?? none}</Row>
          <Row label={t('field_address')}>{address || none}</Row>
        </ProfileSection>
        <ProfileSection id="g-profile" title={t('section_profile')}>
          <Row label={t('field_nationality')}>{countryName ?? none}</Row>
          <Row label={t('field_dob')}>{guest.dob ? <span className="num">{formatAd(guest.dob, locale)}</span> : none}</Row>
          <Row label={t('field_company')}>{guest.company ?? none}</Row>
          <Row label={t('field_marketing_consent')}>{guest.marketingConsent ? t('yes') : t('no')}</Row>
        </ProfileSection>
        <ProfileSection
          id="g-documents"
          title={t('section_documents')}
          action={guest.canSeePii && anyPii && !pii && props.revealPii && (
            <Button size="sm" variant="outline" pending={revealing} onClick={reveal}>{t('show_pii')}</Button>
          )}
        >
          <Row label={t('field_id_doc_type')}>{guest.idDocType ? docLabels[guest.idDocType] : none}</Row>
          <Row label={t('field_id_doc_number')}>{piiValue('idDocNumber')}</Row>
          <Row label={t('field_passport_no')}>{piiValue('passportNo')}</Row>
          <Row label={t('field_visa_no')}>{piiValue('visaNo')}</Row>
        </ProfileSection>
        <section aria-labelledby="g-notes-heading" className="space-y-2">
          <div className="flex min-h-8 items-center">
            <h2 id="g-notes-heading" className="text-sm font-medium">{t('field_notes')}</h2>
          </div>
          <p className="
            rounded-md border bg-card px-4 py-2.5 text-sm whitespace-pre-line
          "
          >
            {guest.notes ?? (
              <span className="text-muted-foreground">
                {t('no_notes')}
              </span>
            )}
          </p>
        </section>
      </div>
      {revealError && <p role="alert" className="text-sm text-destructive">{revealError}</p>}
      {pii && <p className="text-xs text-muted-foreground">{t('pii_audit_note')}</p>}

      <section aria-labelledby="g-stays" className="space-y-2">
        <h2 id="g-stays" className="text-sm font-medium">{t('section_stays')}</h2>
        {props.stays}
      </section>

      {actions && (
        <Sheet open={editing} onOpenChange={setEditing}>
          <SheetContent className="
            w-full gap-0
            sm:max-w-md
          "
          >
            <SheetHeader className="px-5 pt-5 pb-4">
              <SheetTitle>{t('edit_title')}</SheetTitle>
              <SheetDescription>{t('sheet_edit_description')}</SheetDescription>
            </SheetHeader>
            {editing && (
              <GuestForm
                guest={guest}
                canSeePii={guest.canSeePii}
                submit={actions.updateGuest}
                reveal={actions.revealGuestPii}
                idScans={actions.idScans}
                submissionKey={submissionKey}
                phoneCountry={props.phoneCountry}
                onSaved={({ changed }) => {
                  setEditing(false);
                  setPii(null);
                  setNotice(changed === false ? t('notice_unchanged') : t('notice_saved'));
                  router.refresh();
                }}
              />
            )}
          </SheetContent>
        </Sheet>
      )}
    </div>
  );
}
