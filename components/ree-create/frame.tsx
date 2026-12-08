'use client';

import type { ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon } from '@/components/ui/icons';
import { UI_ROOT } from '@/components/ui/kit/root';
import { useI18n } from '@/i18n/client';
import '@/components/ree-form/ree-form.css';
import './ree-create.css';

export type Step = 1 | 2 | 3;
const STEPS = [1, 2, 3] as const;

/**
 * The page around every step of `/rees/new` (mock-up `.wz`): back link,
 * title, the three step pills, then the step's card and its sticky foot.
 * Without `onStep` there is no Ree yet, and only the first step is open.
 * The steps are buttons: to the unsaved-changes warning a link to another
 * `?step=` leaves the page.
 */
export function CreateFrame({ step, onStep, disabled = false, children }: { step: Step; onStep?: (step: Step) => void; disabled?: boolean; children: ReactNode }) {
  const { t } = useI18n();
  const c = t.reeCreate;
  return (
    <main className={`${UI_ROOT} ui-page is-glow rnew`}>
      <div className="ui-page-in rnew-in">
        <Link href="/rees" className="ui-link rnew-back">
          <Icon name="arrowLeft" className="" />
          {c.back}
        </Link>
        <h1 className="rnew-h">{c.title}</h1>
        <nav aria-label={c.stepsLabel}>
          <ol className="rnew-steps">
            {STEPS.map((number) => {
              const state = number === step ? ' is-on' : onStep && number < step ? ' is-done' : '';
              const label = (
                <>
                  <span className="rnew-n">{state === ' is-done' ? <Icon name="check" className="" /> : number}</span>
                  {c.steps[number]}
                </>
              );
              return (
                <li key={number}>
                  {onStep ? (
                    <button type="button" className={`rnew-st${state}`} disabled={disabled} aria-current={number === step ? 'step' : undefined} onClick={() => number !== step && onStep(number)}>
                      {label}
                    </button>
                  ) : (
                    <span className={`rnew-st${state}`} aria-current={number === step ? 'step' : undefined}>
                      {label}
                      {number !== step && <small className="ui-sr">{c.locked}</small>}
                    </span>
                  )}
                </li>
              );
            })}
          </ol>
        </nav>
        {children}
      </div>
    </main>
  );
}

/** The step's white card (mock `.wz-card`): its heading, a line under it, then the step. */
export function StepCard({ id, title, lede, hidden, className = '', children }: { id: string; title: ReactNode; lede?: ReactNode; hidden?: boolean; className?: string; children: ReactNode }) {
  return (
    <section className={`rnew-card ${className}`} hidden={hidden} aria-labelledby={id}>
      <h2 id={id}>{title}</h2>
      {lede && <p className="rnew-sub">{lede}</p>}
      {children}
    </section>
  );
}

/** The bar stuck to the bottom of the screen (mock `.wz-foot`): `start` on the left, `end` on the right. */
export function StepFoot({ start, end }: { start?: ReactNode; end: ReactNode }) {
  return (
    <div className="rnew-foot">
      {start}
      <span className="rnew-sp" />
      {end}
    </div>
  );
}
