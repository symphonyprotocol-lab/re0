/**
 * What a dialog does with the browser's own events
 * (components/ui/use-native-dialog.ts), in the order Chrome sends them.
 * `Browser` stands in for its close requests: Escape is a key press first,
 * then a request the page may cancel only once until the user does
 * something else.
 */
import { describe, expect, it } from 'vitest';
import { dialogEvents } from '@/components/ui/use-native-dialog';

class Browser {
  open = false;
  isConnected = true;
  shown = 0;
  /** What the page wants, as React's state. */
  wanted = true;
  closed = 0;
  private cancelled = false;

  constructor(private readonly dismissible: boolean) {
    this.showModal();
  }
  private get element() {
    return this as unknown as HTMLDialogElement;
  }
  private get events() {
    return dialogEvents(() => this.element, { open: this.wanted, dismissible: this.dismissible, onClose: () => { this.closed += 1; this.want(false); } });
  }
  showModal() {
    if (this.open || !this.isConnected) throw new Error('InvalidStateError');
    this.open = true;
    this.shown += 1;
  }
  /** The `close` event comes after the dialog has closed. */
  close(target: unknown = this) {
    if (target === this) {
      if (!this.open) return;
      this.open = false;
    }
    this.events.onClose({ target } as never);
  }
  /** As the hook's effect does after a render. */
  want(open: boolean) {
    if (this.wanted === open) return;
    this.wanted = open;
    if (open && !this.open) this.showModal();
    if (!open) this.close();
  }
  click(target: unknown = this) {
    this.cancelled = false;
    this.events.onClick({ target } as never);
  }
  /** A close request without a key press, such as Android's back gesture. */
  request() {
    let prevented = false;
    if (!this.cancelled) this.events.onCancel({ preventDefault: () => (prevented = true) } as never);
    if (prevented) this.cancelled = true;
    else this.close();
  }
  /** Returns whether the page stopped the key. `in` is the dialog the focused element is in. */
  escape({ matches = false, inside = this, ...event }: { matches?: boolean; inside?: unknown; key?: string; keyCode?: number; nativeEvent?: { isComposing?: boolean }; defaultPrevented?: boolean } = {}) {
    let prevented = event.defaultPrevented ?? false;
    const target = { closest: () => inside, matches: () => matches };
    this.events.onKeyDown({ key: 'Escape', keyCode: 27, nativeEvent: {}, ...event, defaultPrevented: prevented, target, preventDefault: () => (prevented = true) } as never);
    if (!prevented) this.request();
    return prevented;
  }
}

describe('a dialog shown once', () => {
  it('stays through any number of Escapes, backdrop clicks and other close requests', () => {
    const page = new Browser(false);
    for (let i = 0; i < 4; i += 1) page.escape();
    page.click();
    for (let i = 0; i < 4; i += 1) page.request();
    expect([page.open, page.wanted, page.closed]).toEqual([true, true, 0]);
  });

  it('opens again once for each forced close, and never by itself', () => {
    const page = new Browser(false);
    for (let i = 1; i <= 3; i += 1) {
      page.close();
      expect([page.open, page.shown, page.closed]).toEqual([true, i + 1, 0]);
    }
  });

  it('closes for good by its own button, also after a forced close, and may be shown again later', () => {
    const page = new Browser(false);
    page.close();
    page.want(false);
    expect([page.open, page.wanted, page.shown]).toEqual([false, false, 2]);
    page.want(true);
    expect([page.open, page.shown]).toEqual([true, 3]);
  });

  it('does not come back when the button and a forced close meet', () => {
    const page = new Browser(false);
    /* Closed by the browser; its event is still to come when the button's state arrives. */
    page.open = false;
    page.want(false);
    dialogEvents(() => page as never, { open: page.wanted, dismissible: false, onClose: () => undefined }).onClose({ target: page } as never);
    expect([page.open, page.shown]).toEqual([false, 1]);
  });

  it('leaves alone one that is open again, has left the page or was unmounted, and another element’s close', () => {
    const page = new Browser(false);
    let closed = 0;
    const events = (current: unknown = page) => dialogEvents(() => current as never, { open: true, dismissible: false, onClose: () => { closed += 1; } });
    events().onClose({ target: page } as never);
    expect(page.shown).toBe(1);
    page.open = false;
    page.isConnected = false;
    expect(() => events().onClose({ target: page } as never)).not.toThrow();
    expect(() => events(null).onClose({ target: page } as never)).not.toThrow();
    expect(() => events(null).onClose({ target: null } as never)).not.toThrow();
    page.isConnected = true;
    events().onClose({ target: {} } as never);
    expect([page.open, page.shown, closed]).toEqual([false, 1, 0]);
  });

  it('does not take Escape from an input method, a dialog inside it, a field that uses it, or whoever already did', () => {
    const page = new Browser(false);
    const stopped = (event: Parameters<Browser['escape']>[0]) => page.escape(event);
    expect(stopped({})).toBe(true);
    expect(stopped({ nativeEvent: { isComposing: true } })).toBe(false);
    expect(stopped({ keyCode: 229 })).toBe(false);
    expect(stopped({ inside: {} })).toBe(false);
    expect(stopped({ matches: true })).toBe(false);
    expect(stopped({ key: 'Enter' })).toBe(false);
    /* Whatever those led to, it is still there. */
    expect([page.open, page.wanted, page.closed]).toEqual([true, true, 0]);
  });
});

describe('an ordinary dialog', () => {
  it('closes by Escape, the backdrop, another close request or a native close, and is not shown again', () => {
    for (const leave of [(page: Browser) => page.escape(), (page: Browser) => page.click(), (page: Browser) => page.request(), (page: Browser) => page.close()]) {
      const page = new Browser(true);
      leave(page);
      expect([page.open, page.wanted, page.shown]).toEqual([false, false, 1]);
      expect(page.closed).toBeGreaterThan(0);
    }
  });

  it('does not close by a click inside, and never stops the Escape key itself', () => {
    const page = new Browser(true);
    page.click({});
    expect([page.open, page.closed]).toEqual([true, 0]);
    expect(page.escape()).toBe(false);
  });
});
