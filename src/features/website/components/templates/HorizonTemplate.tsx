import type { SiteData } from '../../site';
import { useTranslations } from 'next-intl';
import { cn } from '@/utils/Helpers';
import { pick } from '../../content';
import { AmenityList, ContactBlock, Photo, PolicyList, RoomCard, SectionHeading, SiteButton, SiteFooter, SiteHeader, SiteRoot } from './parts';
import { hasPhoto, headline, mainAction, navSections, wrap } from './siteHelpers';

/**
 * Horizon (Unit 10.1): white ground, a bold sans voice and wide photographs. The headline runs across the
 * top with the photograph full-bleed beneath it; rooms are alternating rows; the gallery is pairs; the page
 * closes on the hotel's name set large.
 */
export function HorizonTemplate(props: { data: SiteData }) {
  const { data } = props;
  const t = useTranslations('Website');
  const { hero, about, gallery } = data.content;
  const tagline = pick(hero.tagline, data.language);
  const aboutBody = pick(about.body, data.language);
  const photos = gallery.filter(image => hasPhoto(data, image));
  const action = mainAction(data, t);
  const heroPhoto = hasPhoto(data, hero.image);

  return (
    <SiteRoot data={data}>
      <SiteHeader data={data} sections={navSections(data, t)} />
      <main id="main">
        <section
          aria-labelledby="site-title"
          className={cn(`flex min-h-[calc(100svh-4rem)] flex-col`, heroPhoto
            ? `
              pt-12
              md:pt-16
            `
            : `justify-center py-16`)}
        >
          <div
            className={cn(wrap, `
              grid arrive gap-6
              md:grid-cols-12 md:items-end md:gap-10
            `)}
          >
            <h1
              id="site-title"
              className="
                site-display text-5xl/[1.02] tracking-[-0.02em]
                text-(--site-ink)
                md:col-span-8 md:text-7xl/[1]
              "
            >
              {headline(data)}
            </h1>
            <div
              className="
                flex flex-col items-start gap-5
                md:col-span-4 md:pb-2
              "
            >
              {tagline && <p className="text-lg/7 text-(--site-muted)">{tagline}</p>}
              <SiteButton href={action.href}>{action.label}</SiteButton>
            </div>
          </div>
          {heroPhoto && (
            <div
              className="
                mt-10 min-h-72 flex-1 arrive overflow-hidden bg-(--site-alt)
                [--arrive-delay:120ms]
                md:mt-14
              "
            >
              <Photo
                data={data}
                image={hero.image}
                sizes="100vw"
                priority
                className="max-h-168"
              />
            </div>
          )}
        </section>

        {data.rooms.length > 0 && (
          <section
            id="rooms"
            aria-labelledby="rooms-title"
            className={cn(wrap, `
              py-20
              md:py-28
            `)}
          >
            <SectionHeading id="rooms-title">{t('rooms_title')}</SectionHeading>
            <div className="
              mt-12 flex flex-col gap-16
              md:gap-20
            "
            >
              {data.rooms.map(room => (
                <RoomCard key={room.id} data={data} room={room} layout="row" sizes="(min-width: 768px) 58vw, 100vw" />
              ))}
            </div>
          </section>
        )}

        {aboutBody && (
          <section
            id="about"
            aria-labelledby="about-title"
            className="
              bg-(--site-alt) py-20
              md:py-28
            "
          >
            <div
              className={cn(wrap, `
                grid gap-10
                md:grid-cols-12 md:items-center md:gap-12
              `)}
            >
              <div className={cn('flex flex-col gap-6', hasPhoto(data, about.image)
                ? `md:col-span-6`
                : `md:col-span-8`)}
              >
                <SectionHeading id="about-title">{pick(about.title, data.language) || t('about_title')}</SectionHeading>
                <p className="
                  max-w-prose text-lg/8 whitespace-pre-line text-(--site-ink)
                "
                >
                  {aboutBody}
                </p>
              </div>
              {hasPhoto(data, about.image) && (
                <div
                  className="
                    aspect-4/3 overflow-hidden bg-(--site-ground)
                    md:col-span-6
                  "
                >
                  <Photo data={data} image={about.image} sizes="(min-width: 768px) 50vw, 100vw" />
                </div>
              )}
            </div>
          </section>
        )}

        {photos.length > 0 && (
          <section
            id="photos"
            aria-labelledby="photos-title"
            className={cn(wrap, `
              py-20
              md:py-28
            `)}
          >
            <SectionHeading id="photos-title">{t('photos_title')}</SectionHeading>
            <div
              className="
                mt-12 grid gap-4
                sm:grid-cols-2
                md:gap-6
              "
            >
              {photos.map(image => (
                <div
                  key={image.mediaId}
                  className="aspect-4/3 overflow-hidden bg-(--site-alt)"
                >
                  <Photo data={data} image={image} sizes="(min-width: 640px) 50vw, 100vw" />
                </div>
              ))}
            </div>
          </section>
        )}

        <section
          id="visit"
          aria-labelledby="visit-title"
          className={cn(wrap, `
            border-t border-(--site-line) py-20
            md:py-28
          `)}
        >
          <div
            className="
              grid gap-12
              md:grid-cols-12
            "
          >
            <div
              className="
                flex flex-col gap-8
                md:col-span-5
              "
            >
              <SectionHeading id="visit-title">{t('visit_title')}</SectionHeading>
              <ContactBlock data={data} />
            </div>
            <div
              className="
                flex flex-col gap-12
                md:col-span-6 md:col-start-7
              "
            >
              <PolicyList data={data} />
              <AmenityList data={data} />
            </div>
          </div>
        </section>

        {/* The type moment: the hotel's name across the column, once */}
        <section aria-label={data.property.name} className={cn(wrap, 'pb-16')}>
          <p
            aria-hidden="true"
            className="
              site-display text-[clamp(3rem,11vw,10rem)]/[0.95]
              tracking-[-0.03em] wrap-break-word text-(--site-ink)
            "
          >
            {data.property.name}
          </p>
        </section>
      </main>
      <SiteFooter data={data} />
    </SiteRoot>
  );
}
