'use client';

import { useRouter } from 'next/navigation';
import { startTransition } from 'react';
import { ReesListError } from '@/components/my-rees/list-states';

/** `/rees` failed to load: the head stays, and 重试 renders the page again. */
export default function ReesError({ reset }: { error: Error; reset: () => void }) {
  const router = useRouter();
  return (
    <ReesListError
      reset={() =>
        startTransition(() => {
          router.refresh();
          reset();
        })
      }
    />
  );
}
