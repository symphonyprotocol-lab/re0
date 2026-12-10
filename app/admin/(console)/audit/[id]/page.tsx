import type { Metadata } from 'next';
import { requireAdministrator } from '@/lib/http/admin';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { auditEntry } from '@/lib/services/admin-audit';
import { serverMessages } from '@/i18n/server';
import { DetailSection, Fields, PageHead } from '@/components/admin/list-kit';
import { ConsolePage } from '@/components/admin/console-topbar';
import { actionLabel, auditTargetHref } from '@/components/admin/audit-kit';
import { ConsoleState, Mono, stamp } from '@/components/admin/govern-kit';
import { BackLink, CodeBlock } from '@/components/ui/kit/records';
import { buttonClass } from '@/components/ui/kit/parts';

type Props = { params: Promise<{ id: string }>; searchParams: Promise<Record<string, string | string[] | undefined>> };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function generateMetadata(): Promise<Metadata> {
  const { t } = await serverMessages();
  return { title: t.consoleRees.audit.detail.title };
}

/** Back to the console page the entry was opened from (the log, the overview, a Ree's log), else the log. */
function backPath(raw: string | string[] | undefined): string {
  const value = (Array.isArray(raw) ? raw[0] : raw) ?? '';
  return value.startsWith('/admin/') && !value.includes('\\') && value.length <= 2000 ? value : '/admin/audit';
}

function pretty(value: unknown): string {
  return JSON.stringify(value ?? null, null, 2);
}

/** `/admin/audit/[id]` (the mockup's aud-d): the entry, and its before / after side by side. Read-only. */
export default async function AuditEntryPage({ params, searchParams }: Props) {
  const administrator = await requireAdministrator();
  const { t } = await serverMessages();
  const a = t.consoleRees.audit;
  const d = a.detail;
  const id = (await params).id;
  const back = backPath((await searchParams).from);
  const row = UUID.test(id) ? await auditEntry(administrator, id) : null;
  /* The way back is the page the entry was opened from, named as that page. */
  const way = back.startsWith('/admin/overview')
    ? { label: t.console.nav.overview, href: back }
    : back.startsWith('/admin/rees/')
      ? { label: t.consoleRees.ree.tabs.audit, href: back }
      : { label: d.crumb, href: back.startsWith('/admin/audit') ? back : '/admin/audit' };
  if (!row) {
    return (
      <ConsolePage>
        <BackLink href={way.href}>{way.label}</BackLink>
        <ConsoleState
          icon="search"
          title={d.notFound}
          actions={
            <Link href={back} className={buttonClass('primary', { small: true })}>
              {d.back}
            </Link>
          }
        />
      </ConsolePage>
    );
  }
  const target = auditTargetHref(row.action, row.target);
  const name = row.administrator ?? a.system;
  return (
    <ConsolePage>
      <BackLink href={way.href}>{way.label}</BackLink>
      <PageHead title={d.title} lede={name} />
      <DetailSection title={d.record}>
        <Fields
          items={[
            [d.id, <Mono key="id">{row.id}</Mono>],
            [d.time, stamp(row.createdAt, true)],
            [d.administrator, name],
            [d.action, `${actionLabel(t, row.action)} · ${row.action}`],
            [
              d.target,
              row.target ? (
                target ? (
                  <Link key="target" className="ui-link" href={target} prefetch={false} title={d.openTarget}>
                    <Mono>{row.target}</Mono>
                  </Link>
                ) : (
                  <Mono key="target">{row.target}</Mono>
                )
              ) : (
                '—'
              ),
            ],
          ]}
        />
      </DetailSection>
      <div className="cn-2">
        {(
          [
            [d.before, row.before],
            [d.after, row.after],
          ] as const
        ).map(([label, value]) => (
          <DetailSection key={label} title={label}>
            <CodeBlock>{pretty(value)}</CodeBlock>
          </DetailSection>
        ))}
      </div>
    </ConsolePage>
  );
}
