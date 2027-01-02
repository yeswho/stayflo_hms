'use client';

import { useTranslations } from 'next-intl';
import { HelpSection, PageHelp } from '@/components/PageHelp';

const STEPS = ['setup', 'in', 'out', 'count', 'cost'] as const;
const TERMS = ['average', 'reorder', 'issue', 'return', 'waste', 'difference'] as const;
const NOTES = ['balance', 'delete', 'sale', 'history'] as const;
const ROLES = ['storekeeper', 'kitchen', 'manager'] as const;

/**
 * How Stores works, for someone new to it: the flow in five steps, the words the page uses, what the
 * system guards, and who does what. The button names come from the page's own labels, so they always
 * match what is on screen.
 */
export function StoresHelp(props: { trigger?: 'icon' | 'link' }) {
  const t = useTranslations('Stores');
  const labels = {
    manage: t('stores_manage'),
    item: t('item_new'),
    opening: t('opening'),
    issue: t('issue'),
    transfer: t('transfer'),
    waste: t('waste'),
    return: t('return'),
    count: t('count'),
    requests: t('requests_link'),
    b: (chunks: React.ReactNode) => (
      <strong className="font-medium text-foreground">
        {chunks}
      </strong>
    ),
  };

  return (
    <PageHelp title={t('help_title')} description={t('help_description')} trigger={props.trigger}>
      <HelpSection title={t('help_steps')}>
        <ol className="space-y-4">
          {STEPS.map((step, i) => (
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
                <p className="font-medium text-foreground">{t(`help_step_${step}_title`)}</p>
                <p>{t.rich(`help_step_${step}`, labels)}</p>
              </div>
            </li>
          ))}
        </ol>
      </HelpSection>

      <HelpSection title={t('help_terms')}>
        <dl className="
          space-y-3
          sm:grid sm:grid-cols-[9rem_1fr] sm:space-y-0 sm:gap-x-4 sm:gap-y-3
        "
        >
          {TERMS.map(term => (
            <div key={term} className="sm:contents">
              <dt className="font-medium text-foreground">{t(`help_term_${term}`)}</dt>
              <dd>{t(`help_term_${term}_text`)}</dd>
            </div>
          ))}
        </dl>
      </HelpSection>

      <HelpSection title={t('help_notes')}>
        <ul className="
          list-disc space-y-2 pl-5
          marker:text-border
        "
        >
          {NOTES.map(note => <li key={note}>{t.rich(`help_note_${note}`, labels)}</li>)}
        </ul>
      </HelpSection>

      <HelpSection title={t('help_roles')}>
        <ul className="space-y-2">
          {ROLES.map(role => (
            <li key={role}>
              <strong className="font-medium text-foreground">{t(`help_role_${role}`)}</strong>
              {' '}
              {t(`help_role_${role}_text`, { requests: labels.requests })}
            </li>
          ))}
        </ul>
      </HelpSection>
    </PageHelp>
  );
}
