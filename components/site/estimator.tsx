'use client';

import { useId, useState } from 'react';
import { CREDIT_USD, ESTIMATOR, QUERY_BASE_FEE } from '@/lib/constants';
import { useI18n } from '@/i18n/client';
import { fill, formatNumber, formatUsd } from '@/i18n/format';

/** The pricing page's slider: answers on your own Ree, in credits, dollars and a share of the Plan's live credits. */
export function Estimator({ planCredits }: { planCredits: number }) {
  const { t, locale } = useI18n();
  const e = t.site.pricing.estimator;
  const id = useId();
  const [answers, setAnswers] = useState<number>(ESTIMATOR.default);
  const credits = answers * QUERY_BASE_FEE;
  const usd = formatUsd(Math.round(credits * CREDIT_USD * 100), locale);
  const share = new Intl.NumberFormat(locale === 'zh' ? 'zh-CN' : 'en-US', { style: 'percent', maximumFractionDigits: 1 }).format(credits / planCredits);
  return (
    <section className="pub-section">
      <h2>{e.title}</h2>
      <p className="pub-text">{e.body}</p>
      <label htmlFor={id} className="price-label">
        {e.label}
        <output htmlFor={id}>{formatNumber(answers, locale)}</output>
      </label>
      <input id={id} type="range" className="price-range" min={ESTIMATOR.min} max={ESTIMATOR.max} step={ESTIMATOR.step} value={answers} aria-valuetext={formatNumber(answers, locale)} onChange={(event) => setAnswers(Number(event.target.value))} />
      <p className="price-estimate" aria-live="polite">
        <strong>{formatNumber(credits, locale)} credits</strong> {fill(e.approx, { usd })} · {fill(e.share, { percent: share })}
      </p>
    </section>
  );
}
