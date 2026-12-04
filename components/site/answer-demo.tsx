'use client';

import { useEffect, useRef, useState } from 'react';
import { WorkspaceLink as Link } from '@/components/shell/workspace-link';
import { Icon, type IconName } from '@/components/ui/icons';
import { Dialog } from '@/components/ui/kit/dialog';
import { Badge, Button, buttonClass, ReeMarkAvatar } from '@/components/ui/kit/parts';
import { useI18n } from '@/i18n/client';

type QuestionId = 'q1' | 'q2' | 'q3';
const QUESTIONS: QuestionId[] = ['q1', 'q2', 'q3'];
const DONE = Number.POSITIVE_INFINITY;
/** The sample Ree's mark: its letters in either language, on the sand colour. */
const DEMO_REE = { id: 'demo', name: 'Product Design', color: 'sand' };

/**
 * The answer, which screen readers find once. On the page it is the words
 * as drawn. In the dialog (`announced`) they are typed out, so those are
 * only drawn, and a copy beside them is there whole from the start: a new
 * element for each question asked (`turn`), so it is read out, the same
 * question again included.
 */
export function DemoAnswer({ text, shown, announced, turn }: { text: string; shown: number; announced: boolean; turn: number }) {
  return (
    <>
      <p className="about-demo-answer" aria-hidden={announced || undefined}>
        {text.slice(0, shown)}
      </p>
      {announced && (
        <div className="ui-sr" aria-live="polite">
          <p key={turn}>{text}</p>
        </div>
      )}
    </>
  );
}

/**
 * A Ree with four sources answering with a citation; the citation opens the
 * passage. In the dialog (`interactive`) you pick the question, and it
 * answers or says it does not know and charges nothing. Scripted and
 * labelled as a sample: no model call.
 */
function DemoWindow({ interactive = false }: { interactive?: boolean }) {
  const { t } = useI18n();
  const d = t.site.demo;
  const [question, setQuestion] = useState<QuestionId>('q1');
  /* How much of the answer has been typed out. */
  const [shown, setShown] = useState(DONE);
  const [source, setSource] = useState(false);
  /* How many questions have been asked. */
  const [turn, setTurn] = useState(0);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  useEffect(() => () => {
    if (timer.current) clearInterval(timer.current);
  }, []);

  const ask = (id: QuestionId) => {
    if (timer.current) clearInterval(timer.current);
    setQuestion(id);
    setSource(false);
    setTurn((count) => count + 1);
    if (id === 'q3' || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return setShown(DONE);
    const { length } = d[id].answer;
    let at = 0;
    setShown(0);
    timer.current = setInterval(() => {
      at += 2;
      if (at < length) return setShown(at);
      if (timer.current) clearInterval(timer.current);
      setShown(DONE);
    }, 30);
  };

  const typing = shown !== DONE;
  const sources: [IconName, keyof typeof d.sources][] = [
    ['file', 'handbook'],
    ['code', 'repo'],
    ['audio', 'audio'],
    ['globe', 'site'],
  ];
  return (
    <>
      {interactive && (
        <div className="about-picks">
          <p className="ui-small">{d.pick}</p>
          {QUESTIONS.map((id) => (
            <button key={id} type="button" className="ui-chip" aria-pressed={question === id} onClick={() => ask(id)}>
              <span>{d[id].question}</span>
            </button>
          ))}
        </div>
      )}
      <div className="about-demo" role="region" aria-label={d.label}>
        <ul className="about-demo-sources">
          {sources.map(([icon, key]) => (
            <li key={key}>
              <Icon name={icon} className="" />
              <span>
                {d.sources[key].name}
                <small>{d.sources[key].note}</small>
              </span>
            </li>
          ))}
        </ul>
        <div className="about-demo-talk">
          <p className="about-demo-ree">
            <ReeMarkAvatar ree={DEMO_REE} />
            <b>{d.ree}</b>
            <Badge tone="ok">{d.ready}</Badge>
            <Badge>{t.site.home.example}</Badge>
          </p>
          <div className="ui-bubble-q">{d[question].question}</div>
          <DemoAnswer text={question === 'q3' ? `${d.noAnswer}\n${d.noAnswerNote}` : d[question].answer} shown={shown} announced={interactive} turn={turn} />
          {question === 'q3' ? (
            <div>
              <Badge>{d.free}</Badge>
            </div>
          ) : (
            !typing && (
              <>
                <button type="button" className="about-demo-cite" aria-expanded={source} onClick={() => setSource((open) => !open)}>
                  <Icon name="file" className="" />
                  <span>1 · {d[question].cite}</span>
                </button>
                {source && (
                  <blockquote className="about-demo-passage">
                    <small>{d.sourceTitle}</small>
                    {d[question].excerpt}
                  </blockquote>
                )}
                <div>
                  <Badge tone="info">{d.charged}</Badge>
                </div>
              </>
            )
          )}
        </div>
      </div>
    </>
  );
}

/** The sample answer on the page. */
export function AnswerDemo() {
  return <DemoWindow />;
}

/** 看看它如何回答: the same window in a dialog, where you pick the question. */
export function DemoButton({ label }: { label: string }) {
  const { t } = useI18n();
  const d = t.site.demo;
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button look="secondary" icon="chat" onClick={() => setOpen(true)}>
        {label}
      </Button>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title={d.dialogTitle}
        subtitle={d.dialogNote}
        icon="chat"
        footer={
          <Link href="/explore" className={buttonClass('primary')}>
            {d.explore}
            <Icon name="arrow" className="" />
          </Link>
        }
      >
        <DemoWindow interactive />
      </Dialog>
    </>
  );
}
