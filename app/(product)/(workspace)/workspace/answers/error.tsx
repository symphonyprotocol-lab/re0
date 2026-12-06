'use client';

import { WorkspaceError } from '@/components/workspace/states';

export default function Error(props: { error: Error & { digest?: string }; reset: () => void }) {
  return <WorkspaceError list="answers" {...props} />;
}
