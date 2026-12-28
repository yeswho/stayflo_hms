import type { ImageRef, LocalizedText, SiteLanguage, WebsiteContent, WebsiteTemplate } from './content';

// What a template renders (Unit 10.1): the content and the live property data it stands on. Pure, so the
// templates can be tested without a database.

export type SitePhoto = { width: number; height: number; smallWidth: number; smallHeight: number };

export type SiteRoomType = {
  id: string;
  name: string;
  maxOccupancy: number;
  maxAdults: number;
  maxChildren: number;
  sort: number;
  isActive: boolean;
};

export type SiteRoom = {
  id: string;
  name: string;
  maxOccupancy: number;
  description: LocalizedText;
  image: ImageRef | null;
};

export type SiteAddress = { line1?: string; line2?: string; city?: string; district?: string; province?: string };

export type SiteData = {
  template: WebsiteTemplate;
  content: WebsiteContent;
  language: SiteLanguage;
  property: {
    name: string;
    address: SiteAddress;
    /** `HH:MM`, the property's own times (Settings → Property). */
    checkinTime: string;
    checkoutTime: string;
  };
  rooms: SiteRoom[];
  /** The library's photographs by id; a reference to one missing here is left out. */
  photos: Record<string, SitePhoto>;
  /** The group's brand colour (Unit 7.4), readable on white; null keeps the template's ink. */
  brandColor: string | null;
  /** Where a photograph's copies are served: `${photoBase}/${id}/large` and `/small`. */
  photoBase: string;
  /** The same page in each language, for the language links. */
  languageHrefs: Record<SiteLanguage, string>;
  /** The site's availability page (Unit 10.2), the main action when set; null where there is none. */
  searchHref: string | null;
};

/**
 * The rooms the site lists: the content's choice in its order, or (none chosen) every active room type by its
 * own order. Inactive and deleted room types are left out, so a room the hotel stops selling disappears.
 */
export function siteRooms(content: WebsiteContent, types: SiteRoomType[]): SiteRoom[] {
  const active = types.filter(type => type.isActive);
  if (content.rooms.length === 0) {
    return [...active]
      .sort((a, b) => a.sort - b.sort || a.name.localeCompare(b.name))
      .map(type => ({ id: type.id, name: type.name, maxOccupancy: type.maxOccupancy, description: { en: '', ne: '' }, image: null }));
  }
  const byId = new Map(active.map(type => [type.id, type]));
  return content.rooms.flatMap((room) => {
    const type = byId.get(room.roomTypeId);
    return type ? [{ id: type.id, name: type.name, maxOccupancy: type.maxOccupancy, description: room.description, image: room.image }] : [];
  });
}

/** `HH:MM` from a Postgres `time` (`14:00:00`). */
export const hhmm = (time: string) => time.slice(0, 5);

/** The address the site shows: street and district (never a postcode), the content's own when given. */
export function siteAddress(content: WebsiteContent, address: SiteAddress, language: SiteLanguage): string[] {
  const own = content.contact.address[language] || content.contact.address[language === 'en' ? 'ne' : 'en'];
  if (own) {
    return own.split('\n').map(line => line.trim()).filter(Boolean);
  }
  const place = [address.city, address.district].filter((part, i, all): part is string => Boolean(part) && all.indexOf(part) === i).join(', ');
  return [address.line1, address.line2, place].filter((line): line is string => Boolean(line));
}
