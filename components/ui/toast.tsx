'use client';

import { createContext, useCallback, useContext, useState, type ReactNode } from 'react';
import { Icon } from '@/components/ui/icons';

const ToastContext = createContext<(message: string) => void>(() => undefined);

/**
 * One short confirmation at a time, bottom centre. The root layout mounts
 * one in the old look (the console, sign-in); the site's frame mounts
 * another inside it with `className`, the new design's root, and whatever
 * is in the frame uses that one.
 */
export function ToastProvider({ className, children }: { className?: string; children: ReactNode }) {
  const [toast, setToast] = useState<{ id: number; message: string } | null>(null);
  const show = useCallback((message: string) => {
    const id = Date.now();
    setToast({ id, message });
    setTimeout(() => setToast((current) => (current?.id === id ? null : current)), 3200);
  }, []);
  return (
    <ToastContext.Provider value={show}>
      {children}
      <div aria-live="polite" className={className ? `${className} ui-toasts` : 'pointer-events-none fixed inset-x-0 bottom-6 z-[80] flex justify-center px-4'}>
        {toast && (
          <div className={className ? 'ui-toast' : 'pointer-events-auto flex items-center gap-2 rounded-lg bg-ink px-4 py-3 text-[12px] font-medium text-white shadow-lg'}>
            {/* The new design's toast is words only (mock-up `.toast`); a tick would also sit on a failure. */}
            {!className && <Icon name="check" className="size-4 text-[#8fc1ff]" />}
            {toast.message}
          </div>
        )}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): (message: string) => void {
  return useContext(ToastContext);
}
