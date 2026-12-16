import { PAYOUT_REVIEW_SIGNALS, QUERY_FEE } from '@/lib/constants';
import type { FundingFlag, PayoutFundingSummary } from '@/lib/domain/payout-funding';
import type { FundingLine, PayoutFunding } from '@/lib/services/payout-funding';
import type { Messages } from '@/i18n';
import type { Locale } from '@/i18n/locale';
import { fill, formatNumber } from '@/i18n/format';
import { CI } from '@/components/admin/console-icon';
import { LinkPager, Person, RecordsTable, Subline, Tag } from '@/components/admin/list-kit';
import { shortDay } from '@/components/admin/payout-kit';
import { Fine, KeyValues, Panel, StatGrid } from '@/components/ui/kit/records';
import './cn-money.css';

const percent = (share: number) => `${Math.round(share * 1000) / 10}%`;
const DAY_MS = 86_400_000;
const FLAGS: FundingFlag[] = ['top_payer', 'fresh_payers', 'exclusive_payers', 'max_fee', 'refunded', 'invite_funded', 'shared_identity', 'shared_wallet'];

/** Each signal, worded with its numbers and threshold: the full warning when raised, a short all-clear when not. */
function flagText(t: Messages, flag: FundingFlag, s: PayoutFundingSummary, locale: Locale, raised: boolean): string {
  const f = raised ? t.consolePayouts.funding.flags : t.consolePayouts.funding.ok;
  const signals = PAYOUT_REVIEW_SIGNALS;
  switch (flag) {
    case 'top_payer':
      return fill(f.top_payer, { share: percent(s.topShare), threshold: percent(signals.topPayerShare) });
    case 'fresh_payers':
      return fill(f.fresh_payers, { n: s.fresh.payers, days: signals.freshPayerDays, share: percent(s.fresh.share), threshold: percent(signals.freshPayerShare) });
    case 'exclusive_payers':
      return fill(f.exclusive_payers, { n: s.exclusive.payers, share: percent(s.exclusive.share), threshold: percent(signals.exclusivePayerShare) });
    case 'shared_identity':
      return fill(f.shared_identity, { n: s.sharedIdentity });
    case 'shared_wallet':
      return fill(f.shared_wallet, { n: s.walletShared });
    case 'max_fee':
      return fill(f.max_fee, { n: s.maxFee.questions, share: percent(s.maxFee.share), max: formatNumber(QUERY_FEE.max, locale), threshold: percent(signals.maxFeeShare) });
    case 'refunded':
      return fill(f.refunded, { credits: formatNumber(s.drawnRefunded, locale), share: percent(s.drawn > 0 ? s.drawnRefunded / s.drawn : 0) });
    case 'invite_funded':
      return fill(f.invite_funded, { credits: formatNumber(s.drawnInvite, locale), share: percent(s.drawn > 0 ? s.drawnInvite / s.drawn : 0), threshold: percent(signals.inviteFundedShare) });
  }
}

type Props = { t: Messages; locale: Locale; data: PayoutFunding };

/**
 * 资金来源和付费人: the figures behind the credits a payout draws on, then
 * every review signal, raised (warn) or clear (ok). A review aid only.
 */
export function FundingSummaryCard({ t, locale, data }: Props) {
  const f = t.consolePayouts.funding;
  const s = data.summary;
  const n = (value: number) => formatNumber(value, locale);
  const untraced = Math.max(0, s.drawn - s.traced);
  return (
    <Panel title={f.title}>
      <StatGrid
        items={[
          { value: n(s.drawn), label: f.kpi.drawn },
          { value: s.drawn ? percent(s.traced / s.drawn) : '—', label: f.kpi.traced },
          { value: n(s.payers), label: f.kpi.payers },
          { value: s.payers ? percent(s.topShare) : '—', label: f.kpi.topShare },
          { value: s.payers ? percent(s.top3Share) : '—', label: f.kpi.top3Share },
          { value: n(s.ownerInvited), label: f.kpi.ownerInvited },
          { value: n(s.questions), label: f.kpi.questions },
          { value: s.drawn ? percent(untraced / s.drawn) : '—', label: f.kpi.untraced },
        ]}
      />
      <div>
        {FLAGS.map((flag) => {
          const raised = s.flags.includes(flag);
          return (
            <p key={flag} className={`cn-flag ${raised ? 'is-warn' : 'is-ok'}`}>
              <CI name={raised ? 'alert' : 'check'} />
              <span>{flagText(t, flag, s, locale, raised)}</span>
            </p>
          );
        })}
      </div>
      {untraced > 0 && <Fine>{fill(f.untraced, { credits: n(untraced) })}</Fine>}
      <Fine>{f.aid}</Fine>
    </Panel>
  );
}

/** 付款人: who paid for those credits, largest first, a page at a time (question counts only). */
export function FundingPayersCard({ t, locale, data, pageHref, back, now = new Date() }: Props & { pageHref: (page: number) => string; back: string; now?: Date }) {
  const f = t.consolePayouts.funding;
  const n = (value: number) => formatNumber(value, locale);
  return (
    <Panel title={f.payersTitle}>
      <RecordsTable
        label={f.payersTitle}
        empty={f.noPayers}
        widths={[1.5, 1.1, 0.7, 0.8, 1.5]}
        head={[f.columns.payer, f.columns.credits, f.columns.questions, f.columns.age, f.columns.signals]}
        rows={data.payers.items.map((payer) => [
          <Person key="payer" name={payer.name} email={payer.email} href={`/admin/users/${payer.userId}?from=${back}`} />,
          `${n(payer.credits)} · ${percent(payer.share)}`,
          n(payer.questions),
          fill(f.ageDays, { n: Math.max(0, Math.floor((now.getTime() - payer.createdAt.getTime()) / DAY_MS)) }),
          payer.disabled || payer.fresh || payer.exclusive || payer.sharesIdentity ? (
            <span key="signals" className="cn-money-inline">
              {payer.disabled && <Tag tone="red">{f.tags.disabled}</Tag>}
              {payer.fresh && <Tag tone="orange">{f.tags.fresh}</Tag>}
              {payer.exclusive && <Tag tone="orange">{f.tags.exclusive}</Tag>}
              {payer.sharesIdentity && <Tag tone="red">{f.tags.shared}</Tag>}
            </span>
          ) : (
            '—'
          ),
        ])}
      />
      <LinkPager t={t} page={data.payers.page} total={data.payers.total} size={data.payers.size} href={pageHref} sizes={[]} />
      <Fine>{f.payersNote}</Fine>
    </Panel>
  );
}

/** 查询费由哪些余额支付: what the questions behind the payout were paid from, in credits. */
export function FundingSourcesCard({ t, locale, data }: Props) {
  const f = t.consolePayouts.funding;
  const n = (value: number) => formatNumber(value, locale);
  const sources = data.summary.sources;
  return (
    <Panel title={f.sourcesTitle}>
      <KeyValues
        items={[
          [f.sources.paid, n(sources.paid)],
          [f.sources.invite, n(sources.invite)],
          [f.sources.bounty, n(sources.bounty)],
          [f.sources.refunded, n(sources.refunded)],
          [f.sources.welcome, n(sources.welcome)],
          [f.sources.redeemed, n(sources.redeemed)],
          [f.sources.console, n(sources.console)],
          [f.sources.earnedFree, n(sources.earnedFree)],
        ]}
      />
      <Fine>{f.sourcesNote}</Fine>
    </Panel>
  );
}

/** 申请人的收入状态: the applicant's earned credits by maturity. */
export function FundingMaturityCard({ t, locale, data, now = new Date() }: Props & { now?: Date }) {
  const f = t.consolePayouts.funding;
  const n = (value: number) => formatNumber(value, locale);
  const m = data.maturity;
  return (
    <Panel title={f.maturityTitle}>
      <KeyValues
        items={[
          [f.withdrawable, n(m.withdrawable)],
          [f.maturing, n(m.maturing)],
          ...m.schedule.map((entry) => [fill(f.maturesOn, { date: shortDay(entry.date, locale, now) }), n(entry.credits)] as const),
          ...(m.later > 0 ? [[f.later, n(m.later)] as const] : []),
          [f.locked, n(m.locked)],
        ]}
      />
    </Panel>
  );
}

/**
 * The review page's funding parts in the mockup's order: the summary, the
 * payers, then the sources and the applicant's earnings side by side. The
 * detail page places them itself; this keeps them together elsewhere.
 */
export function PayoutFundingCards({ t, locale, data, pageHref, back, now = new Date() }: Props & { pageHref: (page: number) => string; back: string; now?: Date }) {
  return (
    <>
      <FundingSummaryCard t={t} locale={locale} data={data} />
      <FundingPayersCard t={t} locale={locale} data={data} pageHref={pageHref} back={back} now={now} />
      <div className="cn-2">
        <FundingSourcesCard t={t} locale={locale} data={data} />
        <FundingMaturityCard t={t} locale={locale} data={data} now={now} />
      </div>
    </>
  );
}

/** The queue's line under each request: distinct payers, the top one's share, how many signals. */
export function FundingSummaryLine({ t, line }: { t: Messages; line: FundingLine | undefined }) {
  const f = t.consolePayouts.funding;
  if (!line || line.payers === 0) return <Subline>{f.lineEmpty}</Subline>;
  return (
    <Subline className={line.flags.length ? 'cn-money-flagged' : ''}>
      {fill(f.line, { payers: line.payers, share: percent(line.topShare) })}
      {line.flags.length > 0 && ` · ${fill(f.lineFlags, { n: line.flags.length })}`}
    </Subline>
  );
}
