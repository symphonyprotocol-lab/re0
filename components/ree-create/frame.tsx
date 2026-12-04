'use client';

import type { ReactNode } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { UI_ROOT } from '@/components/ui/kit/root';
import { useI18n } from '@/i18n/client';
import '@/components/ree-form/ree-form.css';
import './ree-create.css';

export type Step = 1 | 2 | 3;
const STEPS = [1, 2, 3] as const;

/** The page around every step of `/rees/new`. Without `onStep` there is no Ree yet, and only the first step is open. The steps are buttons: to the unsaved-changes warning a link to another `?step=` leaves the page. */
export function CreateFrame({ step, onStep, disabled = false, children }: { step: Step; onStep?: (step: Step) => void; disabled?: boolean; children: ReactNode }) {
  const { t } = useI18n();
  const c = t.reeCreate;
  return (
    <main className={`${UI_ROOT} ui-page`}>
      <div className="ui-page-in">
        <header className="rnew-head">
          <Link href="/rees" className="ui-link">
            {c.back}
          </Link>
          <h1 className="ui-h1">{c.title}</h1>
        </header>
        <nav aria-label={c.stepsLabel}>
          <ol className="rnew-steps">
            {STEPS.map((number) => {
              const label = (
                <>
                  <b>{number}</b>
                  <span>{c.steps[number]}</span>
                </>
              );
              return (
                <li key={number} className={number === step ? 'is-current' : undefined}>
                  {onStep ? (
                    <button type="button" disabled={disabled} aria-current={number === step ? 'step' : undefined} onClick={() => number !== step && onStep(number)}>
                      {label}
                    </button>
                  ) : (
                    <span aria-current={number === step ? 'step' : undefined}>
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
