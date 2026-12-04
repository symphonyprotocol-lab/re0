import { Icon } from '@/components/ui/icons';

/** Questions that open to their answers, the first already open with `firstOpen`. `#faq-1` is an address people may link to. */
export function Faq({ items, firstOpen = false }: { items: { id?: string; q: string; a: string }[]; firstOpen?: boolean }) {
  return (
    <div className="pub-faq">
      {items.map((item, index) => (
        <details key={item.q} id={item.id} open={firstOpen && index === 0}>
          <summary>
            {item.q}
            <Icon name="chevronDown" className="" />
          </summary>
          <p>{item.a}</p>
        </details>
      ))}
    </div>
  );
}
