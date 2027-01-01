'use client';

import type { LucideIcon } from 'lucide-react';
import { Armchair, Banknote, BedDouble, BookOpenText, Briefcase, Building, Building2, Building2 as Buildings, Calculator, CalendarDays, CalendarPlus, CalendarRange, CalendarX2, ChartColumn, ChartPie, ChefHat, ClipboardList, ConciergeBell, CreditCard, DoorOpen, FileUp, Gauge, Globe, HardDrive, Inbox, Landmark, Layers, LayoutDashboard, ListChecks, Loader2, Menu, MoonStar, Network, PackageOpen, Palette, PanelLeftClose, PanelLeftOpen, Presentation, QrCode, Receipt, ReceiptText, Scale, ScrollText, Settings, Table2, Tags, TrendingUp, Truck, UserCog, Users, UserSearch, UsersRound, Wallet, Warehouse, Workflow, Wrench } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { useLinkStatus } from 'next/link';
import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { Link, usePathname } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';

// The property workspace's navigation (ADR-022), also used by platform admin (/admin): a left sidebar on desktop that folds to an icon rail,
// and the same list in a left drawer on tablets and phones. Items arrive from the server already filtered
// by the user's permissions; the server can't send icon components, so they travel as names.

const ICONS = {
  'overview': LayoutDashboard,
  'tape-chart': CalendarRange,
  'new-booking': CalendarPlus,
  'channel-bookings': Inbox,
  'groups': UsersRound,
  'events': Presentation,
  'venues': Armchair,
  'walk-in': DoorOpen,
  'guests': Users,
  'availability': CalendarDays,
  'inventory': Layers,
  'rate-grid': Table2,
  'rate-plans': Tags,
  'pricing-rules': TrendingUp,
  'room-board': BedDouble,
  'hk-tasks': ClipboardList,
  'my-tasks': ListChecks,
  'maintenance': Wrench,
  'room-blocks': CalendarX2,
  'kitchen': ChefHat,
  'waiter': ConciergeBell,
  'menu': BookOpenText,
  'room-qr': QrCode,
  'house-accounts': Receipt,
  'city-ledger': Briefcase,
  'expenses': ReceiptText,
  'cash': Banknote,
  'stores': Warehouse,
  'stock-requests': PackageOpen,
  'vendors': Truck,
  'night-audit': MoonStar,
  'trial-balance': Scale,
  'reports': ChartColumn,
  'rooms': BedDouble,
  'accounting': Calculator,
  'payments': CreditCard,
  'ird': Landmark,
  'channels': Network,
  'website': Globe,
  'settings': Settings,
  'properties': Building2,
  'staff': UserCog,
  'imports': FileUp,
  'consolidation': ChartPie,
  'billing': Wallet,
  'branding': Palette,
  'members': UsersRound,
  'organization': Building,
  // Platform admin (/admin)
  'admin-overview': Gauge,
  'queues': Workflow,
  'storage': HardDrive,
  'organizations': Buildings,
  'users': UserSearch,
  'audit': ScrollText,
} satisfies Record<string, LucideIcon>;

type NavIcon = keyof typeof ICONS;
export type NavItem = { href: string; label: string; icon: NavIcon };
export type NavGroup = { id: string; label: string; items: NavItem[] };

/** The item whose path is the longest prefix of the current one, so /rates/plans lights Rate plans, not Rate grid. */
function activeHref(groups: NavGroup[], pathname: string) {
  let best = '';
  for (const item of groups.flatMap(group => group.items)) {
    if ((pathname === item.href || pathname.startsWith(`${item.href}/`)) && item.href.length > best.length) {
      best = item.href;
    }
  }
  return best;
}

/** A spinner on the link being opened until its page is ready (Next's link status). */
function PendingMark(props: { icon: LucideIcon }) {
  const { pending } = useLinkStatus();
  const Icon = pending ? Loader2 : props.icon;
  return (
    <Icon
      aria-hidden="true"
      className={cn('size-4 shrink-0', pending && `
        animate-spin
        motion-reduce:animate-none
      `)}
    />
  );
}

function NavList(props: { groups: NavGroup[]; collapsed?: boolean; onNavigate?: () => void }) {
  const pathname = usePathname();
  const current = activeHref(props.groups, pathname);
  return (
    <div className="flex flex-col gap-5">
      {props.groups.map(group => (
        // Group labels, not headings: the page's own h1 stays the first heading of the outline
        <div key={group.id} role="group" aria-labelledby={`nav-${group.id}`}>
          <p
            id={`nav-${group.id}`}
            className={cn(`
              mb-1 px-2.5 text-xs font-medium text-muted-foreground
            `, props.collapsed && `sr-only`)}
          >
            {group.label}
          </p>
          <ul className="flex flex-col gap-px">
            {group.items.map((item) => {
              const active = item.href === current;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={props.onNavigate}
                    aria-current={active ? 'page' : undefined}
                    title={props.collapsed ? item.label : undefined}
                    className={cn(
                      `
                        flex h-8 items-center gap-2.5 rounded-md px-2.5 text-sm
                        text-sidebar-foreground transition-colors duration-150
                        ease-out outline-none
                        hover:bg-sidebar-accent hover:text-foreground
                        focus-visible:ring-2 focus-visible:ring-ring
                      `,
                      active && 'bg-sidebar-accent font-medium text-foreground',
                      props.collapsed && 'justify-center px-0',
                    )}
                  >
                    <PendingMark icon={ICONS[item.icon]} />
                    <span className={cn('truncate', props.collapsed && 'sr-only')}>{item.label}</span>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </div>
  );
}

export const SIDEBAR_COOKIE = 'stayflo_sidebar';

/** Desktop (≥ 1024 px): a sticky sidebar under the header, folding to a 56 px icon rail. */
export function WorkspaceSidebar(props: { groups: NavGroup[]; collapsed: boolean }) {
  const t = useTranslations('WorkspaceNav');
  const [collapsed, setCollapsed] = useState(props.collapsed);
  const toggle = () => {
    const next = !collapsed;
    setCollapsed(next);
    // A year; read by the layout so the next page renders at the same width
    document.cookie = `${SIDEBAR_COOKIE}=${next ? 'collapsed' : 'open'}; path=/; max-age=31536000; samesite=lax`;
  };
  return (
    <aside
      className={cn(
        `
          sticky top-14 hidden h-[calc(100dvh-3.5rem)] shrink-0 flex-col
          border-r bg-sidebar transition-[width] duration-200 ease-out
          motion-reduce:transition-none
          lg:flex
          print:hidden
        `,
        collapsed ? 'w-14' : 'w-60',
      )}
    >
      <nav
        aria-label={t('label')}
        className="flex-1 overflow-x-hidden overflow-y-auto px-2 py-4"
      >
        <NavList groups={props.groups} collapsed={collapsed} />
      </nav>
      <div className="border-t p-2">
        <Button
          type="button"
          variant="ghost"
          size="sm"
          onClick={toggle}
          aria-expanded={!collapsed}
          aria-label={collapsed ? t('expand') : t('collapse')}
          className={cn('w-full justify-start text-muted-foreground', collapsed && `
            justify-center px-0
          `)}
        >
          {collapsed ? <PanelLeftOpen aria-hidden="true" /> : <PanelLeftClose aria-hidden="true" />}
          {!collapsed && t('collapse')}
        </Button>
      </div>
    </aside>
  );
}

/** Below 1024 px: a menu button in the header opening the same list in a left drawer. */
export function WorkspaceDrawer(props: { groups: NavGroup[]; title: string; status?: React.ReactNode }) {
  const t = useTranslations('WorkspaceNav');
  const [open, setOpen] = useState(false);
  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon-sm"
          aria-label={t('open_menu')}
          className="lg:hidden"
        >
          <Menu aria-hidden="true" />
        </Button>
      </SheetTrigger>
      <SheetContent side="left" className="w-72 gap-0 bg-sidebar p-0">
        <div className="border-b px-4 py-3">
          <SheetTitle className="truncate text-sm font-semibold">{props.title}</SheetTitle>
          <SheetDescription asChild>
            <div className="mt-0.5 text-xs text-muted-foreground">{props.status}</div>
          </SheetDescription>
        </div>
        <nav
          aria-label={t('label')}
          className="flex-1 overflow-y-auto px-2 py-4"
        >
          <NavList groups={props.groups} onNavigate={() => setOpen(false)} />
        </nav>
      </SheetContent>
    </Sheet>
  );
}
