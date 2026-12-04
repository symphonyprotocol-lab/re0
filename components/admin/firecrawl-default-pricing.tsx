'use client';
import { useEffect, useState, type ReactNode } from 'react';
import type { ServicePricingInput } from '@/lib/domain/service-pricing';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { ServiceCostFields } from '@/components/admin/service-cost-fields';
import { Button } from '@/components/ui/kit/parts';
import { Fine, Panel, Row } from '@/components/ui/kit/records';
import './cn-platform.css';

/** The default parsing cost (the mockup's 默认解析成本): on or off, the price per credit, saved on its own. `footnote` goes under it. */
export function FirecrawlDefaultPricing({ initial, onSaved, footnote }: { initial: ServicePricingInput | null; onSaved: () => Promise<void>; footnote?: ReactNode }) {
  const { t } = useI18n();
  const p = t.servicePricing;
  const [pricing, setPricing] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState('');
  useEffect(() => setPricing(initial), [initial]);
  return (
    <Panel title={p.firecrawlDefault}>
      <form
        className="cn-platform-form"
        onSubmit={async (event) => {
          event.preventDefault();
          setBusy(true);
          setMessage('');
          try {
            const response = await api<{ error?: string }>('/api/admin/firecrawl/pricing', { method: 'PUT', json: { pricing } });
            if (!response.ok) {
              setMessage(response.data.error === 'cost_pricing' ? p.invalid : t.common.errors.generic);
              return;
            }
            await onSaved();
            setMessage(p.saved);
          } catch {
            setMessage(t.common.errors.network);
          } finally {
            setBusy(false);
          }
        }}
      >
        <fieldset disabled={busy} className="cn-platform-cost">
          <ServiceCostFields service="firecrawl" value={pricing} onChange={setPricing} label={p.defaultEnabled} priceLabel={`USD / ${p.units.firecrawl_credits}`} />
          <Row>
            <Button small type="submit" busy={busy}>
              {p.saveDefault}
            </Button>
          </Row>
        </fieldset>
        {message && (
          <p className="ui-fine" role="status">
            {message}
          </p>
        )}
        {footnote && <Fine>{footnote}</Fine>}
      </form>
    </Panel>
  );
}
