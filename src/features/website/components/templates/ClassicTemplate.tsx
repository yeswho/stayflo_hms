import type { SiteData } from '../../site';
import { useTranslations } from 'next-intl';
import { cn } from '@/utils/Helpers';
import { pick } from '../../content';
import { AmenityList, ContactBlock, Photo, PolicyList, RoomCard, SectionHeading, SiteButton, SiteFooter, SiteHeader, SiteRoot } from './parts';
import { hasPhoto, headline, mainAction, navSections, wrap } from './siteHelpers';

/**
 * Classic (Unit 10.1): a warm paper ground and a serif voice. The hero sets the headline beside a tall
 * photograph; the visit block follows with the address set large; rooms are cards; the gallery is an
 * offset trio, then a strip.
 */
export function ClassicTemplate(props: { data: SiteData }) {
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
          className={cn(wrap, `
            grid min-h-[calc(100svh-4rem)] content-center gap-10 py-12
            md:grid-cols-12 md:items-center md:gap-12
          `)}
        >
          <div className={cn('flex arrive flex-col gap-6', heroPhoto
            ? `md:col-span-5`
            : `md:col-span-10`)}
          >
            <h1
              id="site-title"
              className={cn('site-display text-(--site-ink)', heroPhoto
                ? `
                  text-[2.75rem]/[1.08]
                  md:text-6xl/[1.05]
                `
                : `
                  text-5xl/[1.05]
                  md:text-8xl/[1]
                `)}
            >
              {headline(data)}
            </h1>
            {tagline && (
              <p className="max-w-136 text-lg/7 text-(--site-muted)">
                {tagline}
              </p>
            )}
            <SiteButton href={action.href} className="self-start">{action.label}</SiteButton>
          </div>
          {heroPhoto && (
            <div
              className="
                aspect-4/5 arrive overflow-hidden bg-(--site-alt)
                [--arrive-delay:120ms]
                md:col-span-7 md:aspect-auto
                md:h-[min(46rem,calc(100svh-10rem))]
              "
            >
              <Photo data={data} image={hero.image} sizes="(min-width: 768px) 58vw, 100vw" priority />
            </div>
          )}
        </section>

        <section
          id="visit"
          aria-labelledby="visit-title"
          className="
            bg-(--site-alt) py-20
            md:py-28
          "
        >
          <div
            className={cn(wrap, `
              grid gap-12
              md:grid-cols-12
            `)}
          >
            <div
              className="
                flex flex-col gap-8
                md:col-span-7
              "
            >
              <SectionHeading id="visit-title">{t('visit_title')}</SectionHeading>
              <ContactBlock data={data} large />
            </div>
            <PolicyList data={data} className="md:col-span-5" />
          </div>
        </section>

        {aboutBody && (
          <section
            id="about"
            aria-labelledby="about-title"
            className={cn(wrap, `
              py-20
              md:py-28
            `)}
          >
            <div
              className="
                grid gap-10
                md:grid-cols-12 md:gap-12
              "
            >
              {hasPhoto(data, about.image) && (
                <div
                  className="
                    aspect-4/5 overflow-hidden bg-(--site-alt)
                    md:col-span-6
                  "
                >
                  <Photo data={data} image={about.image} sizes="(min-width: 768px) 50vw, 100vw" />
                </div>
              )}
              <div className={cn('flex flex-col gap-6', hasPhoto(data, about.image)
                ? `md:col-span-5 md:col-start-8 md:self-center`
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
            <div
              className="
                mt-12 grid gap-x-8 gap-y-14
                sm:grid-cols-2
                lg:grid-cols-3
              "
            >
              {data.rooms.map(room => (
                <RoomCard key={room.id} data={data} room={room} layout="card" sizes="(min-width: 1024px) 384px, (min-width: 640px) 50vw, 100vw" />
              ))}
            </div>
          </section>
        )}

        {photos.length > 0 && (
          <section
            id="photos"
            aria-labelledby="photos-title"
            className={cn(wrap, `
              border-t border-(--site-line) py-20
              md:py-28
            `)}
          >
            <SectionHeading id="photos-title">{t('photos_title')}</SectionHeading>
            {/* The offset trio: three sizes on one top line, then the rest as a strip of squares */}
            <div
              className="
                mt-12 grid grid-cols-2 gap-4
                md:grid-cols-12 md:items-start md:gap-6
              "
            >
              {photos.slice(0, 3).map((image, i) => (
                <div
                  key={image.mediaId}
                  className={cn('overflow-hidden bg-(--site-alt)', [
                    `
                      col-span-2 aspect-4/5
                      md:col-span-5
                    `,
                    `
                      aspect-square
                      md:col-span-4
                    `,
                    `
                      aspect-4/3
                      md:col-span-3
                    `,
                  ][i])}
                >
                  <Photo data={data} image={image} sizes={['(min-width: 768px) 40vw, 100vw', '(min-width: 768px) 33vw, 50vw', '(min-width: 768px) 25vw, 50vw'][i]!} />
                </div>
              ))}
            </div>
            {photos.length > 3 && (
              <div
                className="
                  mt-4 grid grid-cols-2 gap-4
                  md:mt-6 md:grid-cols-4 md:gap-6
                "
              >
                {photos.slice(3).map(image => (
                  <div
                    key={image.mediaId}
                    className="aspect-square overflow-hidden bg-(--site-alt)"
                  >
                    <Photo data={data} image={image} sizes="(min-width: 768px) 25vw, 50vw" />
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {data.content.amenities.length > 0 && (
          <section
            aria-label={t('amenities_title')}
            className={cn(wrap, `
              border-t border-(--site-line) py-20
              md:py-28
            `)}
          >
            <AmenityList data={data} className="max-w-3xl" level={2} />
          </section>
        )}
      </main>
      <SiteFooter data={data} />
    </SiteRoot>
  );
}
