'use client';

import type { AiAnswerView } from '@/lib/domain/post';
import { useI18n } from '@/i18n/client';
import { Icon } from '@/components/ui/icons';
import './posts.css';

/** A feed card's AI answer, for everyone on a public post once it passed review (its asker at once): its first lines, greyed, marked as not a Ree's -- in place of "暂时没有 Ree 能回答". */
export function AiPreview({ ai }: { ai: AiAnswerView }) {
  const { t } = useI18n();
  const a = t.posts.ai;
  if (ai.state !== 'answered' && ai.state !== 'skipped_balance') return null;
  return (
    <div className="post-answers-preview ai-preview">
      <div className="post-answerers">
        <span>
          <Icon name="sparkle" className="" />
          {ai.state === 'answered' ? a.preview : a.previewSkipped}
        </span>
      </div>
      {ai.state === 'answered' && (
        <div className="post-top-answer">
          <span className="ai-mark is-small" aria-hidden="true">
            <Icon name="sparkle" className="" />
          </span>
          <div className="min-w-0">
            <p>{ai.text}</p>
          </div>
        </div>
      )}
    </div>
  );
}
