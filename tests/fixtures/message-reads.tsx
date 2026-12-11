'use client';

/*
 * Ways client code reads messages, for tests/unit/i18n-scopes.test.ts to
 * check that tests/fixtures/client-messages.ts sees each of them. Never
 * rendered.
 */
import type { Messages } from '@/i18n';
import { useI18n } from '@/i18n/client';

type Labels = Pick<Messages, 'login' | 'billing'>;

function byParameter(labels: Messages['home']) {
  return labels.resume;
}

function byPick({ login }: Labels) {
  return login.title;
}

function whole(t: ReturnType<typeof useI18n>["t"]) {
  return { ...t.roles };
}

export function Reads({ copy }: { copy: Messages }) {
  const { t } = useI18n();
  const { t: { explore } } = useI18n();
  const words = useI18n().t;
  const { posts } = t;
  const { ask } = posts;
  const { ui: { footer } } = words;
  const key = 'pause' as 'pause' | 'resume';
  return [
    ask,
    footer,
    explore.tabs,
    t['share'].button,
    t.home[key],
    byParameter(copy.home),
    byPick(copy),
    whole(copy),
    ((x: { label: string }) => x.label)({ label: t.statistics.period.label }),
  ];
}
