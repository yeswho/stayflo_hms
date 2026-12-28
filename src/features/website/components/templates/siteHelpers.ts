import type { useTranslations } from 'next-intl';
import type { ImageRef } from '../../content';
import type { SiteData } from '../../site';
import { pick } from '../../content';

// What the templates compute from the site's data (Unit 10.1), kept out of the component files.

type SiteT = ReturnType<typeof useTranslations<'Website'>>;

export const wrap = 'mx-auto w-full max-w-[75rem] px-5 md:px-10 xl:px-0';

/** The page's main action: dates and prices (Unit 10.2), else call, else write, else the rooms. */
export function mainAction(data: SiteData, t: SiteT) {
  if (data.searchHref) {
    return { href: data.searchHref, label: t('action_dates') };
  }
  return contactAction(data, t);
}

/** How a guest books until online booking (Unit 10.3): call, else write, else the rooms. */
export function contactAction(data: SiteData, t: SiteT) {
  const { phone, email } = data.content.contact;
  if (phone) {
    return { href: `tel:${phone.replace(/[^\d+]/g, '')}`, label: t('action_call') };
  }
  if (email) {
    return { href: `mailto:${email}`, label: t('action_email') };
  }
  return { href: '#rooms', label: t('action_rooms') };
}

export const hasPhoto = (data: SiteData, image: ImageRef | null): image is ImageRef => Boolean(image && data.photos[image.mediaId]);

/** The hero's headline: the hotel's own, else its name. */
export const headline = (data: SiteData) => pick(data.content.hero.headline, data.language) || data.property.name;

/** The sections a template's nav links to, in page order, leaving out the ones with nothing to show. */
export function navSections(data: SiteData, t: SiteT) {
  const about = pick(data.content.about.body, data.language);
  return [
    data.rooms.length > 0 && { id: 'rooms', label: t('nav_rooms') },
    about && { id: 'about', label: t('nav_about') },
    data.content.gallery.some(image => hasPhoto(data, image)) && { id: 'photos', label: t('nav_photos') },
    { id: 'visit', label: t('nav_visit') },
  ].filter((section): section is { id: string; label: string } => Boolean(section));
}
