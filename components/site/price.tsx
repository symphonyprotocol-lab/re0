import type { PriceView } from '@/lib/domain/pricing';
import type { Locale, Messages } from '@/i18n';
import { fill, formatUsd } from '@/i18n/format';
import { Badge } from '@/components/ui/kit/parts';

/** What a product costs now, after what it costs without the promotion. */
export function Price({ price, locale }: { price: PriceView; locale: Locale }) {
  return (
    <>
      {price.promotional && <del className="pub-old-price">{formatUsd(price.priceMinor, locale)}</del>}
      <span>{formatUsd(price.effectivePriceMinor, locale)}</span>
    </>
  );
}

/** What the promotion is: a Plan's is for the first period only. */
export function Promotion({ price, kind, locale, labels }: { price: PriceView; kind: 'plan' | 'pack'; locale: Locale; labels: Messages['site']['prices'] }) {
  if (!price.promotional) return null;
  return (
    <p className="pub-promotion">
      <Badge tone="info">{labels.promotion}</Badge> {kind === 'plan' ? fill(labels.planPromotion, { price: formatUsd(price.priceMinor, locale) }) : labels.packPromotion}
    </p>
  );
}
