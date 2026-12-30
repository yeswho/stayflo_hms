'use client';

import { Button } from '@/components/ui/button';

/** Prints the page; hidden on paper. */
export function PrintButton(props: { label: string }) {
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      className="
        mt-2
        print:hidden
      "
      onClick={() => window.print()}
    >
      {props.label}
    </Button>
  );
}
