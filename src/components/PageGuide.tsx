'use client';

import type { Messages } from 'next-intl';
import { useTranslations } from 'next-intl';
import { HelpSection, PageHelp } from '@/components/PageHelp';

/** The pages with a guide: each is a key of `PageGuide` in the locale files. */
export type GuidePage = keyof Messages['PageGuide'];

type Guide = {
  steps?: Record<string, unknown>;
  terms?: Record<string, unknown>;
  notes?: Record<string, unknown>;
};

const bold = (chunks: React.ReactNode) => (
  <strong className="font-medium text-foreground">
    {chunks}
  </strong>
);

/**
 * How a page works, for someone new to it: the question-mark button beside the page title that opens
 * the page's guide (what it is for, how to use it step by step, the words it uses, and what to know), in
 * the side sheet. The text is the page's `PageGuide` entry in the locale files; its steps, terms and notes
 * are listed in the order written, and a guide without terms or notes leaves the section out.
 */
export function PageGuide(props: { page: GuidePage }) {
  const t = useTranslations('PageGuide');
  const parts = useTranslations('PageGuideParts');
  const page = props.page;
  const guide = t.raw(page as never) as Guide;
  const keys = (part: keyof Guide) => Object.keys(guide[part] ?? {});
  // Keys are built from the entry itself, so the typed key lookup is relaxed here only
  const text = (key: string) => (t.rich as unknown as (key: string, values: object) => React.ReactNode)(key, { b: bold });
  const plain = (key: string) => t(key as never);
  const steps = keys('steps');
  const terms = keys('terms');
  const notes = keys('notes');

  return (
    <PageHelp title={plain(`${page}.title`)} description={text(`${page}.description`)}>
      {steps.length > 0 && (
        <HelpSection title={parts('steps')}>
          <ol className="space-y-4">
            {steps.map((step, i) => (
              <li key={step} className="grid grid-cols-[1.5rem_1fr] gap-x-2">
                <span
                  aria-hidden="true"
                  className="
                    mt-px flex size-5 items-center justify-center rounded-full
                    border num text-xs text-foreground
                  "
                >
                  {i + 1}
                </span>
                <div>
                  <p className="font-medium text-foreground">{plain(`${page}.steps.${step}.title`)}</p>
                  <p>{text(`${page}.steps.${step}.text`)}</p>
                </div>
              </li>
            ))}
          </ol>
        </HelpSection>
      )}

      {terms.length > 0 && (
        <HelpSection title={parts('terms')}>
          <dl className="
            space-y-3
            sm:grid sm:grid-cols-[9rem_1fr] sm:space-y-0 sm:gap-x-4 sm:gap-y-3
          "
          >
            {terms.map(term => (
              <div key={term} className="sm:contents">
                <dt className="font-medium text-foreground">{plain(`${page}.terms.${term}.term`)}</dt>
                <dd>{text(`${page}.terms.${term}.text`)}</dd>
              </div>
            ))}
          </dl>
        </HelpSection>
      )}

      {notes.length > 0 && (
        <HelpSection title={parts('notes')}>
          <ul className="
            list-disc space-y-2 pl-5
            marker:text-border
          "
          >
            {notes.map(note => <li key={note}>{text(`${page}.notes.${note}`)}</li>)}
          </ul>
        </HelpSection>
      )}
    </PageHelp>
  );
}
