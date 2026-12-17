import type { SetupStep } from '../model';
import { useTranslations } from 'next-intl';
import { Link } from '@/libs/I18nNavigation';
import { cn } from '@/utils/Helpers';
import { SETUP_STEPS } from '../model';

export type StepState = 'done' | 'current' | 'locked';

/**
 * The wizard's step list: done steps and the first open one are links (to look again or add more), later
 * ones wait. The order is the information here, so the steps are numbered.
 */
export function SetupSteps(props: { states: Record<SetupStep, StepState>; shown: SetupStep | 'done'; href: (step: SetupStep) => string }) {
  const t = useTranslations('SetupPage');
  return (
    <nav aria-label={t('steps_label')}>
      <ol className="space-y-1">
        {SETUP_STEPS.map((step, index) => {
          const state = props.states[step];
          const isShown = props.shown === step;
          const marker = (
            <span
              aria-hidden
              className={cn(
                `
                  flex size-6 shrink-0 items-center justify-center rounded-full
                  border num text-xs
                `,
                state === 'done'
                  ? `border-foreground bg-foreground text-background`
                  : isShown
                    ? `border-foreground text-foreground`
                    : `text-muted-foreground`,
              )}
            >
              {state === 'done'
                ? (
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      viewBox="0 0 24 24"
                      className="size-3.5"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth={2.5}
                      strokeLinecap="round"
                      strokeLinejoin="round"
                    >
                      <path d="M5 12l5 5L20 7" />
                    </svg>
                  )
                : index + 1}
            </span>
          );
          const label = (
            <span className="min-w-0">
              <span className="block">{t(`step_${step}`)}</span>
              <span className="sr-only">{t(`state_${state}`)}</span>
            </span>
          );
          const row = 'flex items-center gap-3 rounded-md px-2 py-2 text-sm';
          return (
            <li key={step}>
              {state === 'locked' || step === 'property'
                ? (
                    <div
                      className={cn(row, state === 'locked'
                        ? `text-muted-foreground`
                        : '', isShown && `font-medium`)}
                      aria-current={isShown ? 'step' : undefined}
                    >
                      {marker}
                      {label}
                    </div>
                  )
                : (
                    <Link
                      href={props.href(step)}
                      aria-current={isShown ? 'step' : undefined}
                      className={cn(row, `
                        transition-colors
                        hover:bg-accent
                        focus-visible:outline-2 focus-visible:outline-ring
                      `, isShown && `bg-accent font-medium`)}
                    >
                      {marker}
                      {label}
                    </Link>
                  )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
