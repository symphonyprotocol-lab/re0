'use client';

import { AccountError } from '@/components/account/states';

export default function Error(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <AccountError {...props} width="list" page="notifications" />;
}
