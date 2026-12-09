import { describe, expect, it } from 'vitest';
import { decodeLastProperty, encodeLastProperty, propertySlugFromPath } from './PropertyRouting';

describe('propertySlugFromPath', () => {
  it('finds the property slug with and without a locale prefix', () => {
    expect(propertySlugFromPath('/dashboard/kathmandu')).toBe('kathmandu');
    expect(propertySlugFromPath('/dashboard/hotel-yak/settings')).toBe('hotel-yak');
    expect(propertySlugFromPath('/ne/dashboard/kathmandu/settings')).toBe('kathmandu');
  });

  it('ignores group-level pages and non-dashboard paths', () => {
    expect(propertySlugFromPath('/dashboard')).toBeNull();
    expect(propertySlugFromPath('/ne/dashboard/')).toBeNull();
    expect(propertySlugFromPath('/dashboard/staff')).toBeNull();
    expect(propertySlugFromPath('/dashboard/organization-profile/organization-members')).toBeNull();
    expect(propertySlugFromPath('/dashboard/properties')).toBeNull();
    expect(propertySlugFromPath('/sign-in')).toBeNull();
    expect(propertySlugFromPath('/dashboard/Bad_Slug')).toBeNull();
  });
});

describe('last property cookie', () => {
  it('round-trips for the same organization only', () => {
    const value = encodeLastProperty('org_a', 'kathmandu');

    expect(decodeLastProperty(value, 'org_a')).toBe('kathmandu');
    expect(decodeLastProperty(value, 'org_b')).toBeNull();
    expect(decodeLastProperty(undefined, 'org_a')).toBeNull();
    expect(decodeLastProperty('org_a:staff', 'org_a')).toBeNull();
    expect(decodeLastProperty('org_a:../x', 'org_a')).toBeNull();
  });
});
