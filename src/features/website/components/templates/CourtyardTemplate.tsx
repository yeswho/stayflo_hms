import type { SiteData } from '../../site';
import { useTranslations } from 'next-intl';
import { cn } from '@/utils/Helpers';
import { pick } from '../../content';
import { AmenityList, ContactBlock, Photo, PolicyList, SectionHeading, SiteButton, SiteFooter, SiteHeader, SiteLink, SiteRoot } from './parts';
import { hasPhoto, headline, mainAction, navSections, wrap } from './siteHelpers';

/**
 * Courtyard (Unit 10.1): a stone ground and a high-contrast display serif, led by type. The headline is set
 * large above the photograph; rooms are a ruled list; the gallery is a wall; the visit section is the page's
 * one band in the brand colour.
 */
export function CourtyardTemplate(props: { data: SiteData }) {
  const { data } = props;
  const t = useTranslations('Website');
  const { hero, about, gallery, contact } = data.content;
  const tagline = pick(hero.tagline, data.language);
  const aboutBody = pick(about.body, data.language);
  const photos = gallery.filter(image => hasPhoto(data, image));
  const action = mainAction(data, t);
  const heroPhoto = hasPhoto(data, hero.image);
  const ask = (name: string) => contact.email
    ? `mailto:${contact.email}?subject=${encodeURIComponent(name)}`
    : contact.phone ? `tel:${contact.phone.replace(/[^\d+]/g, '')}` : null;

  return (
    <SiteRoot data={data}>
      <SiteHeader data={data} sections={navSections(data, t)} />
      <main id="main">
        <section
          aria-labelledby="site-title"
          className={cn(wrap, `
            flex min-h-[calc(100svh-4rem)] flex-col justify-center gap-8 py-10
            md:gap-10
          `)}
        >
          <h1
            id="site-title"
            className="
              arrive site-display text-[clamp(2.75rem,6.5vw,6rem)]/[1]
              tracking-[-0.02em] text-(--site-ink)
            "
          >
            {headline(data)}
          </h1>
          <div
            className="
              grid gap-8
              md:grid-cols-12 md:items-end md:gap-10
            "
          >
            {heroPhoto && (
              <div
                className="
                  aspect-3/2 arrive overflow-hidden bg-(--site-alt)
                  [--arrive-delay:120ms]
                  md:col-span-8 md:aspect-auto
                  md:h-[clamp(16rem,calc(100svh-24rem),34rem)]
                "
              >
                <Photo data={data} image={hero.image} sizes="(min-width: 768px) 66vw, 100vw" priority />
              </div>
            )}
            <div
              className={cn(`
                flex arrive flex-col items-start gap-5 [--arrive-delay:200ms]
              `, heroPhoto
                ? `md:col-span-4`
                : `md:col-span-6`)}
            >
              {tagline && <p className="text-lg/7 text-(--site-muted)">{tagline}</p>}
              <SiteButton href={action.href}>{action.label}</SiteButton>
            </div>
          </div>
        </section>

        {aboutBody && (
          <section
            id="about"
            aria-labelledby="about-title"
            className={cn(wrap, `
              border-t border-(--site-line) py-20
              md:py-28
            `)}
          >
            <div
              className="
                grid gap-10
                md:grid-cols-12 md:gap-12
              "
            >
              <SectionHeading id="about-title" className="md:col-span-4">{pick(about.title, data.language) || t('about_title')}</SectionHeading>
              <div
                className="
                  flex flex-col gap-10
                  md:col-span-8
                "
              >
                <p className="
                  max-w-160 text-xl/9 whitespace-pre-line text-(--site-ink)
                "
                >
                  {aboutBody}
                </p>
                {hasPhoto(data, about.image) && (
                  <div className="aspect-3/2 overflow-hidden bg-(--site-alt)">
                    <Photo data={data} image={about.image} sizes="(min-width: 768px) 66vw, 100vw" />
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {data.rooms.length > 0 && (
          <section
            id="rooms"
            aria-labelledby="rooms-title"
            className={cn(wrap, `
              border-t border-(--site-line) py-20
              md:py-28
            `)}
          >
            <SectionHeading id="rooms-title">{t('rooms_title')}</SectionHeading>
            <ul className="mt-12 border-t border-(--site-line)">
              {data.rooms.map((room) => {
                const description = pick(room.description, data.language);
                const link = ask(room.name);
                return (
                  <li
                    key={room.id}
                    className="
                      grid gap-5 border-b border-(--site-line) py-8
                      sm:grid-cols-12 sm:gap-8
                    "
                  >
                    {hasPhoto(data, room.image) && (
                      <div
                        className="
                          aspect-4/3 overflow-hidden bg-(--site-alt)
                          sm:col-span-4
                        "
                      >
                        <Photo data={data} image={room.image} sizes="(min-width: 640px) 33vw, 100vw" />
                      </div>
                    )}
                    <div className={cn('flex flex-col gap-2', hasPhoto(data, room.image)
                      ? `sm:col-span-8`
                      : `sm:col-span-12`)}
                    >
                      <div className="
                        flex flex-wrap items-baseline justify-between gap-x-6
                        gap-y-1
                      "
                      >
                        <h3 className="
                          site-display text-3xl/tight text-(--site-ink)
                        "
                        >
                          {room.name}
                        </h3>
                        <p className="text-base/6 text-(--site-muted)">{t('sleeps', { count: room.maxOccupancy })}</p>
                      </div>
                      {description && (
                        <p className="
                          max-w-prose text-base/7 whitespace-pre-line
                          text-(--site-ink)
                        "
                        >
                          {description}
                        </p>
                      )}
                      {link && (
                        <SiteLink
                          href={link}
                          className="mt-1 self-start text-base"
                        >
                          {t('room_ask')}
                        </SiteLink>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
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
            {/* The wall: each photograph at its own ratio, in columns */}
            <div
              className="
                mt-12 columns-1 gap-4
                sm:columns-2
                md:gap-6
                lg:columns-3
              "
            >
              {photos.map(image => (
                <div
                  key={image.mediaId}
                  className="
                    mb-4 break-inside-avoid overflow-hidden bg-(--site-alt)
                    md:mb-6
                  "
                >
                  <Photo
                    data={data}
                    image={image}
                    sizes="(min-width: 1024px) 33vw, (min-width: 640px) 50vw, 100vw"
                    className="h-auto"
                  />
                </div>
              ))}
            </div>
          </section>
        )}

        <section
          id="visit"
          aria-labelledby="visit-title"
          className="
            site-band py-20
            md:py-28
          "
        >
          <div
            className={cn(wrap, `
              grid gap-10
              md:grid-cols-12
            `)}
          >
            <SectionHeading id="visit-title" className="md:col-span-4">{t('visit_title')}</SectionHeading>
            <ContactBlock data={data} large className="md:col-span-8" />
          </div>
        </section>

        <section
          aria-label={t('policies_title')}
          className={cn(wrap, `
            py-20
            md:py-28
          `)}
        >
          <div
            className="
              grid gap-12
              md:grid-cols-2 md:gap-16
            "
          >
            <PolicyList data={data} />
            <AmenityList data={data} />
          </div>
        </section>
      </main>
      <SiteFooter data={data} />
    </SiteRoot>
  );
}
