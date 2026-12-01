import { Icon } from '@/components/ui/icons';

/** Questions that open to their answers. `#faq-q3` is an address people may link to. */
export function Faq({ items }: { items: { id?: string; q: string; a: string }[] }) {
  return (
    <div className="pub-faq">
      {items.map((item) => (
        <details key={item.q} id={item.id}>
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
