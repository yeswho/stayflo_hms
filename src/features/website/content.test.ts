import { describe, expect, it } from 'vitest';
import { ZodError } from 'zod';
import { CONTENT_VERSION, ContentVersionError, emptyContent, mediaInUse, migrateContent, pick, SECTION_SCHEMAS, upgradeContent } from './content';
import { siteAddress, siteRooms } from './site';

// The website's versioned content model (Unit 10.1): defaults for every field, upgrades from older stored
// versions, and the fallbacks the templates rely on.

const A = '00000000-0000-4000-8000-00000000000a';
const B = '00000000-0000-4000-8000-00000000000b';
const C = '00000000-0000-4000-8000-00000000000c';

describe('website content versions', () => {
  it('fills every section from an object holding only its version', () => {
    const content = upgradeContent({ version: CONTENT_VERSION });

    expect(content).toEqual(emptyContent());
    expect(content).toMatchObject({
      hero: { headline: { en: '', ne: '' }, image: null },
      rooms: [],
      gallery: [],
      amenities: [],
      contact: { phone: '', email: '', address: { en: '', ne: '' } },
    });
  });

  it('keeps what a stored section gives and defaults the rest, field by field', () => {
    const content = upgradeContent({ version: 1, hero: { headline: { en: 'On the lake' } }, amenities: ['wifi'] });

    expect(content.hero).toEqual({ headline: { en: 'On the lake', ne: '' }, tagline: { en: '', ne: '' }, image: null });
    expect(content.amenities).toEqual(['wifi']);
  });

  it('refuses content with no version, a version this code has no path from, or one newer than this code', () => {
    expect(() => upgradeContent({ hero: {} })).toThrow(ContentVersionError);
    expect(() => upgradeContent(null)).toThrow(ContentVersionError);
    expect(() => upgradeContent({ version: 0 })).toThrow(ContentVersionError);
    expect(() => upgradeContent({ version: CONTENT_VERSION + 1 })).toThrow(/newer than this code/);
  });

  it('runs each migration in turn from the stored version up to the target', () => {
    // A future version 2 renames `amenities` to `facilities`, and version 3 splits out `wifi`: each step sees the last one's output
    const migrations = [
      { from: 2, up: ({ facilities, ...rest }: Record<string, unknown>) => ({ ...rest, facilities: (facilities as string[]).filter(f => f !== 'wifi'), wifi: (facilities as string[]).includes('wifi') }) },
      { from: 1, up: ({ amenities, ...rest }: Record<string, unknown>) => ({ ...rest, facilities: amenities }) },
    ];

    expect(migrateContent({ version: 1, amenities: ['garden', 'wifi'], hero: { headline: { en: 'Kept' } } }, migrations, 3)).toEqual({
      version: 3,
      facilities: ['garden'],
      wifi: true,
      hero: { headline: { en: 'Kept' } },
    });
    expect(migrateContent({ version: 2, facilities: ['wifi'] }, migrations, 3)).toEqual({ version: 3, facilities: [], wifi: true });
    expect(() => migrateContent({ version: 1 }, migrations.slice(0, 1), 3)).toThrow(/No migration from website content version 1/);
    // Stored content already at the current version passes through untouched
    expect(migrateContent({ version: CONTENT_VERSION, amenities: ['garden'] })).toEqual({ version: CONTENT_VERSION, amenities: ['garden'] });
  });

  it('reports content that is still invalid after upgrading', () => {
    expect(() => upgradeContent({ version: 1, amenities: ['jacuzzi'] })).toThrow(ZodError);
  });
});

describe('website content rules', () => {
  it('refuses a room type or a photo listed twice, an unknown amenity, and a bad phone or email', () => {
    expect(SECTION_SCHEMAS.rooms.safeParse([{ roomTypeId: A }, { roomTypeId: A }]).success).toBe(false);
    expect(SECTION_SCHEMAS.gallery.safeParse([{ mediaId: A }, { mediaId: A }]).success).toBe(false);
    expect(SECTION_SCHEMAS.amenities.safeParse(['wifi', 'wifi']).success).toBe(false);
    expect(SECTION_SCHEMAS.contact.safeParse({ phone: '+977 61-465 300' }).success).toBe(true);
    expect(SECTION_SCHEMAS.contact.safeParse({ phone: 'ring reception' }).success).toBe(false);
    expect(SECTION_SCHEMAS.contact.safeParse({ email: 'front@fewa.example' }).success).toBe(true);
    expect(SECTION_SCHEMAS.contact.safeParse({ email: 'front desk' }).success).toBe(false);
  });

  it('falls back to the other language, then to nothing', () => {
    expect(pick({ en: 'Lakeside', ne: 'लेकसाइड' }, 'ne')).toBe('लेकसाइड');
    expect(pick({ en: 'Lakeside', ne: '' }, 'ne')).toBe('Lakeside');
    expect(pick({ en: '', ne: 'लेकसाइड' }, 'en')).toBe('लेकसाइड');
    expect(pick({ en: '', ne: '' }, 'en')).toBe('');
  });

  it('collects every photo the content uses', () => {
    const content = upgradeContent({
      version: 1,
      hero: { image: { mediaId: A } },
      rooms: [{ roomTypeId: B, image: { mediaId: B } }],
      gallery: [{ mediaId: A }, { mediaId: C }],
    });

    expect([...mediaInUse(content)].sort()).toEqual([A, B, C]);
  });
});

describe('what the templates stand on', () => {
  const type = (id: string, name: string, sort: number, isActive = true) => ({ id, name, sort, isActive, maxOccupancy: 2, maxAdults: 2, maxChildren: 0 });
  const types = [type(A, 'Suite', 2), type(B, 'Twin', 1), type(C, 'Annex', 0, false)];

  it('lists every active room type by its own order when none is chosen', () => {
    expect(siteRooms(emptyContent(), types).map(room => room.name)).toEqual(['Twin', 'Suite']);
  });

  it('lists the chosen rooms in their order, leaving out inactive and unknown ones', () => {
    const content = upgradeContent({ version: 1, rooms: [{ roomTypeId: A, description: { en: 'Corner room' } }, { roomTypeId: C }, { roomTypeId: '00000000-0000-4000-8000-0000000000ff' }, { roomTypeId: B }] });

    expect(siteRooms(content, types).map(room => [room.name, room.description.en])).toEqual([['Suite', 'Corner room'], ['Twin', '']]);
  });

  it('shows the site\'s own address, else the street and the town, never the postcode', () => {
    const address = { line1: 'Lakeside Road', city: 'Pokhara', district: 'Kaski', postalCode: '33700' } as never;

    expect(siteAddress(emptyContent(), address, 'en')).toEqual(['Lakeside Road', 'Pokhara, Kaski']);
    expect(siteAddress(emptyContent(), { city: 'Pokhara', district: 'Pokhara' }, 'en')).toEqual(['Pokhara']);

    const own = upgradeContent({ version: 1, contact: { address: { en: 'Gate 3, Lakeside\nPokhara' } } });

    expect(siteAddress(own, address, 'ne')).toEqual(['Gate 3, Lakeside', 'Pokhara']);
  });
});
