'use client';

import { CircleHelp } from 'lucide-react';
import { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { cn } from '@/utils/Helpers';

/**
 * How a page works, for someone new to it: a quiet question-mark button beside the page title (or a text
 * link, in an empty state) that opens the explanation in the right-hand side sheet, so the page stays in
 * view beside it (DESIGN.md: no modal for what needs no interruption). `?` opens it from anywhere on the
 * page outside a text field; Escape closes it.
 */
export function PageHelp(props: {
  /** The button's accessible name and the sheet's title, e.g. "How Stores works". */
  title: string;
  description?: React.ReactNode;
  children: React.ReactNode;
  trigger?: 'icon' | 'link';
  /** Only one trigger on a page should answer `?`. */
  shortcut?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const shortcut = props.shortcut ?? props.trigger !== 'link';

  useEffect(() => {
    if (!shortcut) {
      return undefined;
    }
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing = target?.closest('input, textarea, select, [contenteditable="true"], [role="dialog"]');
      if (event.key === '?' && !typing && !event.ctrlKey && !event.metaKey && !event.altKey) {
        event.preventDefault();
        setOpen(true);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [shortcut]);

  return (
    <>
      {props.trigger === 'link'
        ? (
            <Button
              type="button"
              variant="link"
              className="
                h-auto gap-1.5 p-0 text-sm text-muted-foreground underline
                decoration-border underline-offset-4
                hover:text-foreground hover:decoration-current
              "
              onClick={() => setOpen(true)}
            >
              <CircleHelp aria-hidden="true" className="size-4" />
              {props.title}
            </Button>
          )
        : (
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="
                rounded-full text-muted-foreground
                hover:text-foreground
              "
              aria-label={props.title}
              aria-keyshortcuts={shortcut ? '?' : undefined}
              title={props.title}
              onClick={() => setOpen(true)}
            >
              <CircleHelp aria-hidden="true" className="size-[18px]" />
            </Button>
          )}
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent className={cn('w-full overflow-y-auto', 'sm:max-w-lg')}>
          <SheetHeader className="border-b px-6 pt-6 pb-4">
            <SheetTitle>{props.title}</SheetTitle>
            {props.description && (
              <SheetDescription className="max-w-[60ch] text-pretty">
                {props.description}
              </SheetDescription>
            )}
          </SheetHeader>
          <div className="px-6 pt-5 pb-8">{props.children}</div>
        </SheetContent>
      </Sheet>
    </>
  );
}

/** One titled part of a help sheet, ruled off from the one before it. */
export function HelpSection(props: { title: string; children: React.ReactNode }) {
  return (
    <section className="
      border-t pt-5 pb-6
      first:border-t-0 first:pt-0
    "
    >
      <h3 className="mb-3 text-sm font-semibold">{props.title}</h3>
      <div className="space-y-2 text-sm/relaxed text-muted-foreground">{props.children}</div>
    </section>
  );
}
