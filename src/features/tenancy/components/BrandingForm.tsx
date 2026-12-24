'use client';

import type { BrandingView } from '../brandingModel';
import type { ActionResult } from '@/server/action';
import { useTranslations } from 'next-intl';
import { useRef, useState, useTransition } from 'react';
import { BrandLogo } from '@/components/BrandLogo';
import { Field } from '@/components/form/Field';
import { describedBy, textareaClass } from '@/components/form/fieldProps';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useRouter } from '@/libs/I18nNavigation';
import { contrastOnWhite, INVOICE_FOOTER_MAX, isPrintableColor, LOGO_MAX_BYTES, LOGO_TYPES, MIN_CONTRAST_ON_WHITE } from '../brandingModel';

type Calls = {
  requestUpload: (input: unknown) => Promise<{ key: string; url: string } | null>;
  save: (call: { input: unknown }) => Promise<ActionResult<unknown>>;
};

const HEX = /^#[0-9a-f]{6}$/i;
const INK = '#18181b';

/**
 * /dashboard/branding (Unit 7.4): the group's logo, its colour and an invoice footer, with a preview of the
 * top of a printed invoice. Saved together; a new logo uploads straight to storage first and only counts once
 * saved.
 */
export function BrandingForm(props: { orgName: string; branding: BrandingView & { logoKey: string | null }; calls: Calls }) {
  const t = useTranslations('BrandingPage');
  const router = useRouter();
  const fileRef = useRef<HTMLInputElement>(null);
  const [logoKey, setLogoKey] = useState(props.branding.logoKey);
  const [logoPreview, setLogoPreview] = useState(props.branding.logoUrl);
  const [color, setColor] = useState(props.branding.primaryColor ?? '');
  const [footer, setFooter] = useState(props.branding.invoiceFooter ?? '');
  const [logoError, setLogoError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [pending, start] = useTransition();

  const trimmed = color.trim();
  const colorError = trimmed === ''
    ? undefined
    : !HEX.test(trimmed)
        ? t('error_color_format')
        : !isPrintableColor(trimmed)
            ? t('error_color_contrast', { ratio: contrastOnWhite(trimmed).toFixed(1), min: MIN_CONTRAST_ON_WHITE })
            : undefined;
  const ink = trimmed && !colorError ? trimmed : INK;
  const footerError = footer.length > INVOICE_FOOTER_MAX ? t('error_footer_long', { max: INVOICE_FOOTER_MAX }) : undefined;

  const upload = async (picked: File) => {
    setLogoError(null);
    setNotice(null);
    if (!(LOGO_TYPES as readonly string[]).includes(picked.type)) {
      setLogoError(t('error_logo_type'));
      return;
    }
    if (picked.size > LOGO_MAX_BYTES) {
      setLogoError(t('error_logo_size'));
      return;
    }
    setUploading(true);
    try {
      const target = await props.calls.requestUpload({ contentType: picked.type, bytes: picked.size });
      const put = target && await fetch(target.url, { method: 'PUT', body: picked, headers: { 'Content-Type': picked.type } }).catch(() => null);
      if (!target || !put?.ok) {
        setLogoError(t('error_logo_upload'));
        return;
      }
      setLogoKey(target.key);
      setLogoPreview(URL.createObjectURL(picked));
    } finally {
      setUploading(false);
    }
  };

  const submit = () => {
    setError(null);
    setNotice(null);
    if (colorError || footerError) {
      return;
    }
    start(async () => {
      const result = await props.calls.save({ input: { logoKey, primaryColor: trimmed || null, invoiceFooter: footer.trim() || null } });
      if (result.ok) {
        setNotice(t('saved'));
        router.refresh();
        return;
      }
      const fields = result.error.fieldErrors ?? {};
      if (fields.logoKey) {
        setLogoError(fields.logoKey.includes('type') ? t('error_logo_type') : t('error_logo_upload'));
        return;
      }
      setError(result.error.code === 'FORBIDDEN'
        ? t('error_forbidden')
        : result.error.code === 'TENANT_SUSPENDED' ? t('error_suspended') : t('error_generic'));
    });
  };

  return (
    <form
      noValidate
      className="
        grid gap-8
        lg:grid-cols-[minmax(0,1fr)_minmax(0,26rem)]
      "
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="flex max-w-xl flex-col gap-6">
        <Field id="brand-logo" label={t('logo_label')} hint={props.branding.storage ? t('logo_hint') : undefined} error={logoError ?? undefined}>
          <div className="flex flex-wrap items-center gap-3">
            <div className="
              flex h-16 w-40 items-center justify-center rounded-md border paper
              bg-card p-2
            "
            >
              {logoPreview
                ? (
                    <BrandLogo
                      src={logoPreview}
                      alt={t('logo_alt')}
                      className="max-h-full max-w-full object-contain"
                    />
                  )
                : <span className="text-xs text-muted-foreground">{t('no_logo')}</span>}
            </div>
            <input
              ref={fileRef}
              id="brand-logo"
              type="file"
              accept={LOGO_TYPES.join(',')}
              className="sr-only"
              disabled={!props.branding.storage || uploading}
              onChange={(event) => {
                const picked = event.target.files?.[0];
                event.target.value = '';
                if (picked) {
                  void upload(picked);
                }
              }}
              {...describedBy('brand-logo', logoError ?? undefined, props.branding.storage)}
            />
            <Button type="button" size="sm" variant="outline" pending={uploading} disabled={!props.branding.storage} onClick={() => fileRef.current?.click()}>
              {logoKey ? t('replace_logo') : t('upload_logo')}
            </Button>
            {logoKey && (
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => {
                  setLogoKey(null);
                  setLogoPreview(null);
                  setLogoError(null);
                }}
              >
                {t('remove_logo')}
              </Button>
            )}
          </div>
          {!props.branding.storage && (
            <p className="mt-2 text-sm text-muted-foreground">
              {t('no_storage')}
            </p>
          )}
        </Field>

        <Field id="brand-color" label={t('color_label')} hint={t('color_hint')} error={colorError}>
          <div className="flex items-center gap-2">
            <input
              type="color"
              aria-label={t('color_picker')}
              className="
                h-9 w-11 cursor-pointer rounded-md border bg-transparent p-1
              "
              value={HEX.test(trimmed) ? trimmed.toLowerCase() : INK}
              onChange={event => setColor(event.target.value)}
            />
            <Input
              id="brand-color"
              className="w-32 num"
              placeholder="#1d4ed8"
              spellCheck={false}
              autoComplete="off"
              value={color}
              onChange={event => setColor(event.target.value)}
              {...describedBy('brand-color', colorError, true)}
            />
            {trimmed && (
              <Button type="button" size="sm" variant="ghost" onClick={() => setColor('')}>{t('clear_color')}</Button>
            )}
          </div>
        </Field>

        <Field id="brand-footer" label={t('footer_label')} hint={t('footer_hint', { max: INVOICE_FOOTER_MAX })} error={footerError}>
          <textarea
            id="brand-footer"
            className={textareaClass}
            rows={3}
            value={footer}
            onChange={event => setFooter(event.target.value)}
            {...describedBy('brand-footer', footerError, true)}
          />
        </Field>
        {/* Only near the limit: the hint already says how long it may be */}
        {footer.length > INVOICE_FOOTER_MAX * 0.8 && (
          <p className="-mt-4 text-right num text-xs text-muted-foreground" aria-hidden="true">{`${footer.length}/${INVOICE_FOOTER_MAX}`}</p>
        )}

        <div className="flex items-center gap-3">
          <Button type="submit" pending={pending} disabled={uploading || Boolean(colorError) || Boolean(footerError)}>{t('save')}</Button>
          <p
            aria-live="polite"
            className={notice
              ? `text-sm text-muted-foreground`
              : `sr-only`}
          >
            {notice}
          </p>
        </div>
        {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      </div>

      <section aria-labelledby="brand-preview">
        <h2 id="brand-preview" className="mb-2 text-sm font-medium">{t('preview_title')}</h2>
        {/* Always ink on white, like the printed page (`.paper`, DESIGN.md) */}
        <div className="rounded-md border paper bg-card p-5 text-xs">
          <div className="flex items-start justify-between gap-4 border-b pb-3" style={{ borderBottomColor: ink }}>
            <div className="min-w-0">
              {logoPreview && (
                <BrandLogo
                  src={logoPreview}
                  className="mb-2 block max-h-10 max-w-36 object-contain"
                />
              )}
              <p className="truncate text-base font-semibold" style={{ color: ink }}>{props.orgName}</p>
              <p className="text-muted-foreground">{t('preview_address')}</p>
            </div>
            <p className="font-semibold tracking-wide uppercase">{t('preview_tax_invoice')}</p>
          </div>
          <p className="flex justify-between gap-4 border-b py-2">
            <span>{t('preview_line')}</span>
            <span className="num">5,000.00</span>
          </p>
          <p className="flex justify-between gap-4 py-2 font-semibold">
            <span>{t('preview_total')}</span>
            <span className="num">5,650.00</span>
          </p>
          {footer.trim() && (
            <p className="
              border-t pt-2 text-center whitespace-pre-line
              text-muted-foreground
            "
            >
              {footer.trim()}
            </p>
          )}
        </div>
        <p className="mt-2 text-xs text-muted-foreground">{t('preview_note')}</p>
      </section>
    </form>
  );
}
