'use client';

import { useTranslations } from 'next-intl';
import { useParams } from 'next/navigation';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Link } from '@/libs/I18nNavigation';

export type SwitcherProperty = { id: string; slug: string; name: string };

/**
 * Header menu for switching between the properties the user can open (PRD FR-1.4). The current
 * property comes from the URL, so two tabs can show two properties (ADR-022).
 */
export function PropertySwitcher(props: { properties: SwitcherProperty[]; homeSlug?: string }) {
  const params = useParams<{ propertySlug?: string }>();
  // On organization pages, the property the sidebar's links point at
  return <PropertySwitcherMenu properties={props.properties} currentSlug={params?.propertySlug ?? props.homeSlug} />;
}

export function PropertySwitcherMenu(props: { properties: SwitcherProperty[]; currentSlug?: string }) {
  const t = useTranslations('PropertySwitcher');
  const current = props.properties.find(p => p.slug === props.currentSlug);

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" className="max-w-52 truncate px-2 font-medium">
          {current?.name ?? t('choose_property')}
          <span aria-hidden="true" className="ml-1 text-muted-foreground">▾</span>
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start">
        <DropdownMenuLabel>{t('label')}</DropdownMenuLabel>
        {props.properties.length === 0 && (
          <DropdownMenuItem disabled>{t('none')}</DropdownMenuItem>
        )}
        {props.properties.map(item => (
          <DropdownMenuItem key={item.id} asChild>
            <Link href={`/dashboard/${item.slug}`} aria-current={item.slug === current?.slug ? 'page' : undefined}>
              {item.name}
              {item.slug === current?.slug && (
                <span className="ml-auto pl-3 text-muted-foreground">
                  ✓
                </span>
              )}
            </Link>
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem asChild>
          <Link href="/dashboard/properties">{t('all_properties')}</Link>
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
