'use client';

import type { ImageRef, LocalizedText } from '../content';
import type { PhotoView } from '../service/photos';
import { ImageOff, ImagePlus } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { textareaClass } from '@/components/form/fieldProps';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/utils/Helpers';
import { LIMITS } from '../content';

// The editor's own controls (Unit 10.1): a text in both languages, and a photo chosen from the library.

const LANGUAGES = ['en', 'ne'] as const;

/**
 * One text in English and Nepali, side by side from `md`. A language left empty shows the other one on the
 * site, so only one is needed.
 */
export function LocalizedField(props: {
  id: string;
  label: string;
  hint?: string;
  value: LocalizedText;
  max: number;
  rows?: number;
  onChange: (value: LocalizedText) => void;
}) {
  const t = useTranslations('WebsiteEditor');
  return (
    <fieldset className="space-y-1.5" aria-describedby={props.hint ? `${props.id}-hint` : undefined}>
      <legend className="text-sm leading-none font-medium">{props.label}</legend>
      <div
        className="
          grid gap-3 pt-1.5
          md:grid-cols-2
        "
      >
        {LANGUAGES.map((language) => {
          const id = `${props.id}-${language}`;
          const value = props.value[language];
          const near = value.length > props.max * 0.85;
          return (
            <div key={language} className="space-y-1">
              <div className="flex items-baseline justify-between gap-2">
                <label htmlFor={id} className="text-xs text-muted-foreground">{t(`language_${language}`)}</label>
                {near && <span className="num text-xs text-muted-foreground">{t('chars_left', { count: props.max - value.length })}</span>}
              </div>
              {props.rows
                ? (
                    <textarea
                      id={id}
                      lang={language}
                      rows={props.rows}
                      maxLength={props.max}
                      value={value}
                      className={textareaClass}
                      onChange={event => props.onChange({ ...props.value, [language]: event.target.value })}
                    />
                  )
                : (
                    <Input
                      id={id}
                      lang={language}
                      maxLength={props.max}
                      value={value}
                      onChange={event => props.onChange({ ...props.value, [language]: event.target.value })}
                    />
                  )}
            </div>
          );
        })}
      </div>
      {props.hint && (
        <p
          id={`${props.id}-hint`}
          className="text-xs text-muted-foreground"
        >
          {props.hint}
        </p>
      )}
    </fieldset>
  );
}

/** A thumbnail of one of the library's photographs (its small copy). */
export function Thumb(props: { src: string; alt?: string; className?: string }) {
  return (
    <span className={cn('block overflow-hidden rounded-md border bg-muted', props.className)}>
      {/* eslint-disable-next-line next/no-img-element -- the resized copy, served privately by the preview route */}
      <img
        src={props.src}
        alt={props.alt ?? ''}
        loading="lazy"
        decoding="async"
        className="size-full object-cover"
      />
    </span>
  );
}

/**
 * A photo for one place on the site: its thumbnail and description, "Choose photo" opening the library in a
 * side sheet, and "Remove". Removing here only takes it off this place; the library keeps it.
 */
export function PhotoPicker(props: {
  id: string;
  label: string;
  value: ImageRef | null;
  photos: PhotoView[];
  photoUrl: (id: string) => string;
  onChange: (value: ImageRef | null) => void;
  onUpload: () => void;
  uploading: boolean;
}) {
  const t = useTranslations('WebsiteEditor');
  const [open, setOpen] = useState(false);
  const chosen = props.value && props.photos.some(photo => photo.id === props.value!.mediaId) ? props.value : null;

  return (
    <div className="space-y-3">
      <p id={`${props.id}-label`} className="text-sm leading-none font-medium">{props.label}</p>
      <div className="flex flex-wrap items-center gap-3">
        {chosen
          ? (
              <Thumb
                src={props.photoUrl(chosen.mediaId)}
                className="aspect-4/3 w-40"
              />
            )
          : (
              <span className="
                flex aspect-4/3 w-40 items-center justify-center rounded-md
                border border-dashed text-muted-foreground
              "
              >
                <ImageOff aria-hidden="true" className="size-4" />
                <span className="sr-only">{t('no_photo')}</span>
              </span>
            )}
        <div className="flex flex-wrap gap-2">
          <Button type="button" size="sm" variant="outline" aria-describedby={`${props.id}-label`} onClick={() => setOpen(true)}>
            {chosen ? t('photo_change') : t('photo_choose')}
          </Button>
          {chosen && (
            <Button type="button" size="sm" variant="ghost" aria-describedby={`${props.id}-label`} onClick={() => props.onChange(null)}>
              {t('photo_clear')}
            </Button>
          )}
        </div>
      </div>
      {chosen && (
        <LocalizedField
          id={`${props.id}-alt`}
          label={t('photo_alt')}
          hint={t('photo_alt_hint')}
          max={LIMITS.alt}
          value={chosen.alt}
          onChange={alt => props.onChange({ ...chosen, alt })}
        />
      )}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className="
          w-full gap-0 overflow-y-auto
          sm:max-w-xl
        "
        >
          <SheetHeader className="px-5 pt-5">
            <SheetTitle>{t('library_pick_title', { place: props.label })}</SheetTitle>
            <SheetDescription>{t('library_pick_description')}</SheetDescription>
          </SheetHeader>
          <div className="flex flex-col gap-4 p-5">
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="self-start"
              pending={props.uploading}
              onClick={props.onUpload}
            >
              <ImagePlus aria-hidden="true" />
              {t('upload')}
            </Button>
            {props.photos.length === 0
              ? <p className="text-sm text-muted-foreground">{t('library_empty')}</p>
              : (
                  <ul className="
                    grid grid-cols-2 gap-3
                    sm:grid-cols-3
                  "
                  >
                    {props.photos.map(photo => (
                      <li key={photo.id}>
                        <button
                          type="button"
                          aria-pressed={photo.id === chosen?.mediaId}
                          aria-label={t('library_pick_photo', { width: photo.width, height: photo.height })}
                          className="
                            block w-full rounded-md outline-none
                            focus-visible:ring-[3px] focus-visible:ring-ring/50
                            aria-pressed:ring-2 aria-pressed:ring-primary
                          "
                          onClick={() => {
                            props.onChange({ mediaId: photo.id, alt: chosen?.alt ?? { en: '', ne: '' } });
                            setOpen(false);
                          }}
                        >
                          <Thumb
                            src={props.photoUrl(photo.id)}
                            className="aspect-4/3 w-full"
                          />
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
          </div>
        </SheetContent>
      </Sheet>
    </div>
  );
}
