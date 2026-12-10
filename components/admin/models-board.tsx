'use client';

import { useRouter } from 'next/navigation';
import { useEffect, useState } from 'react';
import { MODEL_ID_MAX_LENGTH, MODEL_KINDS, MODEL_NAME_MAX_LENGTH, MODEL_TIMEOUT_MS, type ModelKind } from '@/lib/constants';
import type { GenerationAudience, ModelTransport } from '@/lib/domain/models';
import type { ModelConfigView, ModelUse, RetiredModelView } from '@/lib/services/models';
import type { ServicePricingInput } from '@/lib/domain/service-pricing';
import { ServiceCostFields } from '@/components/admin/service-cost-fields';
import { api } from '@/lib/client/upload';
import { useI18n } from '@/i18n/client';
import { fill, formatDateTime, formatNumber } from '@/i18n/format';
import { CI } from '@/components/admin/console-icon';
import { Modal } from '@/components/admin/console-modal';
import { PageHead, RecordsTable } from '@/components/admin/list-kit';
import { Badge, Button, Checkbox, Field, Input, Note, fieldNote } from '@/components/ui/kit/parts';
import { Fine, Panel, RowTitle, TextAction } from '@/components/ui/kit/records';
import { useToast } from '@/components/ui/toast';
import { ChainBanners, ChainEvents, ChainPanel, type ChainBoard } from '@/components/admin/model-chain';
import { shortTime } from '@/components/admin/traffic';
import './cn-platform.css';

type Board = ChainBoard;

/** The latest re-embed job as the page and `GET /api/admin/models/reembed` answer it (dates as strings). */
export interface ReembedJobView {
  id: string;
  status: 'running' | 'done' | 'failed';
  total: number;
  done: number;
  error: string | null;
  fromName: string | null;
  fromModelConfigId: string | null;
  toName: string | null;
  startedAt: string;
  finishedAt: string | null;
}

const JOB_POLL_MS = 2_000;
const AUDIENCES: GenerationAudience[] = ['free', 'plan'];

/** The re-embed job (the mockup's 全量重向量化任务): its target, status, progress and what the state means for retrieval. */
function JobCard({ job }: { job: ReembedJobView }) {
  const { t, locale } = useI18n();
  const j = t.admin.models.job;
  const percent = job.total > 0 ? Math.min(100, Math.floor((job.done / job.total) * 100)) : job.status === 'done' ? 100 : 0;
  const facts = [
    fill(j.progress, { done: formatNumber(Math.min(job.done, job.total), locale), total: formatNumber(job.total, locale) }),
    fill(j.started, { time: shortTime(job.startedAt) }),
    ...(job.finishedAt ? [fill(j.finished, { time: shortTime(job.finishedAt) })] : []),
  ];
  return (
    <Panel title={j.title}>
      <div aria-live="polite">
        <div className="cn-platform-ln">
          <span>
            <b>{job.toName ?? j.unknown}</b> <Badge tone={job.status === 'running' ? 'info' : job.status === 'failed' ? 'err' : 'ok'}>{j.status[job.status]}</Badge>
            <small>
              {job.fromModelConfigId ? (job.fromName ?? j.unknown) : j.environment} → {job.toName ?? j.unknown}
            </small>
            <small>{facts.join(' · ')}</small>
            {job.status === 'running' && (
              <div className="cn-bar" role="progressbar" aria-label={j.title} aria-valuemin={0} aria-valuemax={100} aria-valuenow={percent}>
                <i style={{ width: `${percent}%` }} />
              </div>
            )}
            <small>
              {job.status === 'running' ? j.running : job.status === 'failed' ? j.failed : j.done}
              {job.status === 'failed' && job.error && <> {fill(j.error, { error: job.error })}</>}
            </small>
          </span>
        </div>
      </div>
    </Panel>
  );
}

export type Deletable = ModelConfigView | RetiredModelView;

export interface Draft {
  id: string | null;
  name: string;
  kind: ModelKind;
  transport: ModelTransport;
  baseUrl: string;
  model: string;
  apiKey: string;
  timeout: number;
  enabled: boolean;
  tail: string | null;
  inputUsdPerMillion: string;
  outputUsdPerMillion: string;
  costPricing: ServicePricingInput | null;
  /** OpenAI-compatible generation: the operator says the model reads images. */
  supportsImages: boolean;
}

/**
 * `/admin/models` (the mockup's 模型配置): a card per list of a primary and
 * backups (ChainPanel; generation has one per audience), the saved entries
 * in a table, the re-embed job and recent switches. Active entries cannot
 * change model or endpoint; generation and transcription switch on
 * activation, embedding starts the full re-embed job, whose progress is
 * polled every two seconds while it runs; no other embedding switch until it
 * ends. Probes send a real request.
 */
export function ModelsBoard({ initial, initialJob }: { initial: Board; initialJob: ReembedJobView | null }) {
  const { t, locale } = useI18n();
  const m = t.admin.models;
  const router = useRouter();
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [probes, setProbes] = useState<Record<string, { busy: boolean; ok?: boolean; text?: string }>>({});
  const [activate, setActivate] = useState<{ config: ModelConfigView; audience: GenerationAudience } | null>(null);
  const [removing, setRemoving] = useState<Deletable | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [job, setJob] = useState<ReembedJobView | null>(initialJob);
  const board = initial;
  const running = job?.status === 'running';

  /* A refresh brings the server's view of the job. */
  useEffect(() => setJob(initialJob), [initialJob]);

  /* While the job runs, poll its progress (the poll also keeps a stalled job moving); refresh once it ends. */
  const jobId = running ? job.id : null;
  useEffect(() => {
    if (!jobId) return;
    let stopped = false;
    const timer = window.setInterval(async () => {
      const result = await api<{ job: ReembedJobView | null }>('/api/admin/models/reembed', { cache: 'no-store' }).catch(() => null);
      if (stopped || !result?.ok) return;
      const next = result.data.job;
      setJob(next);
      if (!next || next.id !== jobId || next.status !== 'running') {
        stopped = true;
        window.clearInterval(timer);
        router.refresh();
      }
    }, JOB_POLL_MS);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [jobId, router]);

  const open = (kind: ModelKind, config?: ModelConfigView) => {
    setError('');
    setDraft(
      config
        ? {
            id: config.id,
            name: config.name,
            kind: config.kind,
            transport: config.transport,
            baseUrl: config.baseUrl ?? '',
            model: config.model,
            apiKey: '',
            timeout: Math.round(config.timeoutMs / 1000),
            enabled: config.enabled || config.enabledPlan,
            tail: config.apiKeyTail,
            inputUsdPerMillion: config.generationPricing?.inputUsdPerMillion ?? '',
            outputUsdPerMillion: config.generationPricing?.outputUsdPerMillion ?? '',
            costPricing: config.costPricing,
            supportsImages: config.supportsImages,
          }
        : { id: null, name: '', kind, transport: 'gateway',
            baseUrl: '', model: '',
            apiKey: '', timeout: 60, enabled: false, tail: null, inputUsdPerMillion: '', outputUsdPerMillion: '', costPricing: null, supportsImages: false },
    );
  };

  const save = async () => {
    if (!draft) return;
    setSaving(true);
    setError('');
    const payload = {
      name: draft.name,
      kind: draft.kind,
      transport: draft.transport,
      baseUrl: draft.transport === 'openai_compatible' ? draft.baseUrl : null,
      model: draft.model,
      apiKey: draft.apiKey,
      timeoutMs: Math.round(draft.timeout * 1000),
      ...(draft.kind === 'generation' && draft.transport === 'openai_compatible' ? { generationPricing: { inputUsdPerMillion: draft.inputUsdPerMillion, outputUsdPerMillion: draft.outputUsdPerMillion }, supportsImages: draft.supportsImages } : {}),
      ...(draft.kind === 'embedding' || draft.kind === 'transcription' ? { costPricing: draft.costPricing } : {}),
    };
    const result = draft.id
      ? await api<{ error?: string }>(`/api/admin/models/${draft.id}`, { method: 'PUT', json: payload })
      : await api<{ error?: string }>('/api/admin/models', { method: 'POST', json: payload });
    setSaving(false);
    if (!result.ok) {
      const code = result.data.error as keyof typeof m.errors | undefined;
      setError(result.data.error === 'cost_pricing' ? t.servicePricing.invalid : code && code in m.errors ? m.errors[code] : t.common.errors.generic);
      return;
    }
    setDraft(null);
    router.refresh();
  };

  const probe = async (config: ModelConfigView) => {
    setProbes((current) => ({ ...current, [config.id]: { busy: true } }));
    const result = await api<{ ok: boolean; latencyMs: number; detail: string }>(`/api/admin/models/${config.id}/probe`, { method: 'POST' });
    setProbes((current) => ({
      ...current,
      [config.id]: {
        busy: false,
        ok: result.ok && result.data.ok,
        text: result.ok && result.data.ok ? fill(m.probeOk, { ms: result.data.latencyMs }) : fill(m.probeFailed, { detail: result.data.detail ?? String(result.status) }),
      },
    }));
    router.refresh();
  };

  const doActivate = async (config: ModelConfigView, audience: GenerationAudience) => {
    setActivate(null);
    if (config.kind === 'embedding') {
      /* The re-embed endpoint creates the job and starts it after answering; with nothing indexed it simply enables the entry. */
      const result = await api<{ error?: string; activated?: boolean; reembed?: boolean; job?: ReembedJobView | null }>('/api/admin/models/reembed', {
        method: 'POST',
        json: { to: config.id },
      });
      if (!result.ok) {
        const code = result.data.error as keyof typeof m.errors | undefined;
        toast(code && code in m.errors ? m.errors[code] : t.common.errors.generic);
        router.refresh();
        return;
      }
      if (result.data.reembed && result.data.job) {
        setJob(result.data.job);
        toast(m.job.startedToast);
      } else if (result.data.activated) toast(m.job.activated);
      router.refresh();
      return;
    }
    const result = await api<{ activated: boolean; reembed: boolean; error?: string }>(`/api/admin/models/${config.id}/activate`, { method: 'POST', json: { audience } });
    if (!result.ok) return toast(t.common.errors.generic);
    router.refresh();
  };

  /* The lists an entry sits in, as the page last saw them; the server checks again (and the running re-embed job). */
  const usesOf = (config: ModelConfigView): ModelUse[] => {
    const uses = new Set(Object.entries(board.chains).filter(([, list]) => list.some((entry) => entry.configId === config.id)).map(([key]) => key as ModelUse));
    if (config.enabled) uses.add(config.kind === 'generation' ? 'generation:free' : (config.kind as ModelUse));
    if (config.enabledPlan) uses.add('generation:plan');
    return [...uses];
  };
  const deletableUses = (config: Deletable): readonly ModelUse[] => ('kind' in config ? usesOf(config) : config.enabled ? (['speech'] as const) : []);
  const blocked = (name: string, uses: readonly ModelUse[]) => fill(m.deleteBlocked, { name, uses: uses.map((use) => m.uses[use]).join(locale === 'zh' ? '、' : ', ') });

  const doDelete = async (config: Deletable) => {
    setDeleting(true);
    const result = await api<{ error?: string; uses?: ModelUse[] }>(`/api/admin/models/${config.id}`, { method: 'DELETE' });
    setDeleting(false);
    setRemoving(null);
    if (!result.ok) {
      const code = result.data.error as keyof typeof m.errors | undefined;
      toast(result.data.error === 'in_use' && result.data.uses?.length ? blocked(config.name, result.data.uses) : code && code in m.errors ? m.errors[code] : t.common.errors.generic);
    } else toast(m.deleted);
    router.refresh();
  };

  const probeLine = (config: ModelConfigView) => {
    const result = probes[config.id];
    if (result?.text) return { ok: Boolean(result.ok), text: result.text };
    // The saved outcome of the last probe, so it survives a reload.
    if (config.lastProbeAt && config.lastProbeOk !== null)
      return { ok: config.lastProbeOk, text: fill(config.lastProbeOk ? m.lastProbeOk : m.lastProbeFailed, { time: formatDateTime(config.lastProbeAt, locale) }) };
    return null;
  };

  const masked = (entry: { hasKey: boolean; apiKeyTail: string | null }) => (entry.hasKey ? ` · …${entry.apiKeyTail ?? ''}` : '');
  const configs = MODEL_KINDS.flatMap((kind) => board.configs.filter((config) => config.kind === kind));
  const usedBy = (uses: readonly ModelUse[]) =>
    uses.length ? (
      <span className="cn-platform-lines">
        {uses.map((use) => (
          <span key={use}>{m.uses[use]}</span>
        ))}
      </span>
    ) : (
      <Badge>{m.inactive}</Badge>
    );
  const removingUses = removing ? deletableUses(removing) : [];

  return (
    <>
      <PageHead
        title={m.title}
        lede={m.lede}
        actions={
          <Button look="primary" small onClick={() => open('generation')}>
            <CI name="plus" />
            {m.add}
          </Button>
        }
      />
      <Fine>{m.info}</Fine>
      <ChainBanners board={board} />
      <VisionWarning board={board} />
      <div className="cn-halves">
        {AUDIENCES.map((audience) => (
          <ChainPanel key={audience} kind="generation" audience={audience} board={board} />
        ))}
        <ChainPanel kind="embedding" audience="free" board={board} />
        <ChainPanel kind="transcription" audience="free" board={board} />
      </div>
      <Panel title={m.saved}>
        <RecordsTable
          label={m.saved}
          empty={m.savedEmpty}
          widths={[1.6, 0.8, 0.8, 1.2, 0.8, 1.8]}
          head={[m.columns.config, m.columns.kind, m.columns.images, m.columns.uses, m.columns.test, '']}
          rows={[
            ...configs.map((config) => {
              const result = probes[config.id];
              const line = probeLine(config);
              const kind = config.kind;
              return [
                <RowTitle key="name" sub={<span className="cn-mono">{`${config.model} · ${m.transports[config.transport]}${masked(config)}`}</span>}>
                  {config.name}
                </RowTitle>,
                m.kinds[kind],
                kind === 'generation' ? (
                  <Badge key="vision" tone={config.readsImages ? 'ok' : config.readsImages === false ? 'err' : undefined}>
                    {config.readsImages ? m.vision.yes : config.readsImages === false ? m.vision.no : m.vision.unknown}
                  </Badge>
                ) : (
                  '—'
                ),
                usedBy(usesOf(config)),
                <span key="test" role="status" className={line ? (line.ok ? 'cn-platform-ok' : 'cn-platform-err') : undefined}>
                  {result?.busy ? m.probing : (line?.text ?? '—')}
                </span>,
                <>
                  <TextAction disabled={result?.busy} onClick={() => probe(config)}>
                    {m.probe}
                  </TextAction>
                  {kind === 'generation'
                    ? AUDIENCES.filter((audience) => !(audience === 'plan' ? config.enabledPlan : config.enabled)).map((audience) => (
                        <TextAction key={audience} onClick={() => setActivate({ config, audience })}>
                          {fill(m.activateFor, { audience: m.audiences[audience] })}
                        </TextAction>
                      ))
                    : !config.enabled && (
                        <TextAction
                          onClick={() => setActivate({ config, audience: 'free' })}
                          disabled={kind === 'embedding' && running}
                          title={kind === 'embedding' && running ? m.job.blocked : undefined}
                        >
                          {kind === 'embedding' ? m.reembed : m.activate}
                        </TextAction>
                      )}
                  <TextAction onClick={() => open(kind, config)}>{m.edit}</TextAction>
                  <TextAction aria-label={`${m.delete} ${config.name}`} onClick={() => setRemoving(config)}>
                    {m.delete}
                  </TextAction>
                </>,
              ];
            }),
            /* Kept voiceover entries (`speech`): readable, and deletable when not marked in use. */
            ...board.retired.map((config) => [
              <RowTitle key="name" sub={<span className="cn-mono">{`${config.model} · ${m.transports[config.transport]}${masked(config)}`}</span>}>
                {config.name}
              </RowTitle>,
              m.retired.title,
              '—',
              config.enabled ? m.retired.lastUsed : <Badge key="use">{m.inactive}</Badge>,
              '—',
              !config.enabled && (
                <TextAction key="delete" aria-label={`${m.delete} ${config.name}`} onClick={() => setRemoving(config)}>
                  {m.delete}
                </TextAction>
              ),
            ]),
          ]}
        />
        {board.retired.length > 0 && <Fine>{m.retired.note}</Fine>}
      </Panel>
      {job ? (
        <div className="cn-2">
          <JobCard job={job} />
          <ChainEvents events={board.events} />
        </div>
      ) : (
        <ChainEvents events={board.events} />
      )}

      <ModelFormDialog draft={draft} setDraft={setDraft} error={error} saving={saving} onSave={() => void save()} onClose={() => setDraft(null)} />
      <ActivateDialog target={activate} onClose={() => setActivate(null)} onConfirm={(config, audience) => doActivate(config, audience)} />
      <DeleteDialog target={removing} blocked={removing && removingUses.length > 0 ? blocked(removing.name, removingUses) : null} deleting={deleting} onClose={() => setRemoving(null)} onConfirm={(config) => doDelete(config)} />
    </>
  );
}

/**
 * Generation entries a list uses (active or paused) that cannot read
 * images: enabled before posts carried them, and never re-checked. Posts
 * with images are refused while any of them is in a list a post may reach
 * (lib/services/post-images.ts `imagesReadableFor`).
 */
function VisionWarning({ board }: { board: Board }) {
  const { t, locale } = useI18n();
  const v = t.admin.models.vision;
  const used = new Set([...board.chains['generation:free'], ...board.chains['generation:plan']].map((entry) => entry.configId));
  const blind = board.configs.filter((config) => config.kind === 'generation' && used.has(config.id) && config.readsImages === false);
  if (blind.length === 0) return null;
  return (
    <Note tone="warn" role="status" avatar={<CI name="alert" />}>
      {fill(v.inUseWarning, { names: blind.map((config) => config.name).join(locale === 'zh' ? '、' : ', ') })}
    </Note>
  );
}

/** Adding or editing an entry (the mockup's 添加/编辑模型配置): an active one keeps its model and endpoint. */
export function ModelFormDialog({ draft, setDraft, error, saving, onSave, onClose }: { draft: Draft | null; setDraft: (draft: Draft) => void; error: string; saving: boolean; onSave: () => void; onClose: () => void }) {
  const { t } = useI18n();
  const m = t.admin.models;
  const locked = Boolean(draft?.id && draft.enabled);
  return (
    <Modal
      open={Boolean(draft)}
      onClose={onClose}
      icon="cpu"
      title={draft?.id ? m.form.editTitle : m.form.createTitle}
      footer={
        <>
          <Button onClick={onClose}>{t.common.actions.cancel}</Button>
          <Button look="primary" type="submit" form="model-form" busy={saving}>
            {m.form.save}
          </Button>
        </>
      }
    >
      {draft && (
        <form
          id="model-form"
          className="cn-platform-form"
          onSubmit={(event) => {
            event.preventDefault();
            onSave();
          }}
        >
          <Fine>{m.form.keyNote}</Fine>
          {!draft.id && <Fine>{m.form.newNote}</Fine>}
          {locked && (
            <Note tone="info" role="status" icon="lock">
              {m.form.lockedNote}
            </Note>
          )}
          {error && (
            <Note tone="err" role="alert" avatar={<CI name="alert" />}>
              {error}
            </Note>
          )}
          <Field id="model-label" label={m.form.name} note={`≤ ${MODEL_NAME_MAX_LENGTH}`}>
            <Input id="model-label" autoComplete="off" required maxLength={MODEL_NAME_MAX_LENGTH} value={draft.name} onChange={(event) => setDraft({ ...draft, name: event.target.value })} />
          </Field>
          <Field id="model-kind" label={m.form.kind}>
            <select
              id="model-kind"
              className="ui-input"
              value={draft.kind}
              disabled={Boolean(draft.id)}
              onChange={(event) => {
                setDraft({ ...draft, kind: event.target.value as ModelKind, costPricing: null });
              }}
            >
              {MODEL_KINDS.map((kind) => (
                <option key={kind} value={kind}>
                  {m.kinds[kind]}
                </option>
              ))}
            </select>
          </Field>
          <Field id="model-transport" label={m.form.transport}>
            <select id="model-transport" className="ui-input" value={draft.transport} disabled={locked} onChange={(event) => setDraft({ ...draft, transport: event.target.value as ModelTransport, inputUsdPerMillion: '', outputUsdPerMillion: '' })}>
              <option value="gateway">{m.transports.gateway}</option>
              <option value="openai_compatible">{m.transports.openai_compatible}</option>
            </select>
          </Field>
          {draft.transport === 'openai_compatible' && (
            <Field id="model-base" label={m.form.baseUrl}>
              <Input id="model-base" type="url" required placeholder="https://api.example.com/v1" value={draft.baseUrl} disabled={locked} onChange={(event) => setDraft({ ...draft, baseUrl: event.target.value })} />
            </Field>
          )}
          <Field id="model-name" label={m.form.model} hint={draft.transport === 'gateway' ? m.form.modelHintGateway : m.form.modelHintCompatible}>
            <Input
              id="model-name"
              className="cn-platform-mono"
              required
              maxLength={MODEL_ID_MAX_LENGTH}
              placeholder="provider/model"
              value={draft.model}
              disabled={locked}
              aria-describedby={fieldNote('model-name')}
              aria-invalid={error === m.errors.model || undefined}
              onChange={(event) => setDraft({ ...draft, model: event.target.value })}
            />
          </Field>
          {draft.kind === 'generation' && draft.transport === 'openai_compatible' && (
            <>
              <Field id="model-input-price" label={m.pricing.input}>
                <Input id="model-input-price" type="number" min="0" max="99999999.999999" step="0.000001" value={draft.inputUsdPerMillion} onChange={(event) => setDraft({ ...draft, inputUsdPerMillion: event.target.value })} />
              </Field>
              <Field id="model-output-price" label={m.pricing.output} hint={m.pricing.manualNote}>
                <Input id="model-output-price" type="number" min="0" max="99999999.999999" step="0.000001" aria-describedby={fieldNote('model-output-price')} value={draft.outputUsdPerMillion} onChange={(event) => setDraft({ ...draft, outputUsdPerMillion: event.target.value })} />
              </Field>
              <Checkbox checked={draft.supportsImages} disabled={locked && draft.supportsImages} note={m.vision.compatibleHint} onChange={(event) => setDraft({ ...draft, supportsImages: event.target.checked })}>
                {m.vision.label}
              </Checkbox>
            </>
          )}
          {(draft.kind === 'embedding' || draft.kind === 'transcription') && (
            <>
              <ServiceCostFields service={draft.kind} value={draft.costPricing} onChange={(costPricing) => setDraft({ ...draft, costPricing })} note={t.servicePricing.modelNote} />
              <Fine>{draft.transport === 'gateway' ? t.servicePricing.gatewayNote : t.servicePricing.unknownNote}</Fine>
            </>
          )}
          <Field id="model-key" label={m.form.apiKey} hint={draft.tail ? fill(m.form.apiKeyKeep, { tail: `…${draft.tail}` }) : m.form.apiKeyHint}>
            <Input
              id="model-key"
              type="password"
              autoComplete="new-password"
              value={draft.apiKey}
              placeholder={draft.tail ? undefined : m.form.apiKeyCarry}
              aria-describedby={fieldNote('model-key')}
              onChange={(event) => setDraft({ ...draft, apiKey: event.target.value })}
            />
          </Field>
          <Field id="model-timeout" label={m.form.timeout}>
            <Input
              id="model-timeout"
              type="number"
              inputMode="numeric"
              required
              step={1}
              min={MODEL_TIMEOUT_MS.min / 1000}
              max={MODEL_TIMEOUT_MS.max / 1000}
              value={draft.timeout}
              onChange={(event) => setDraft({ ...draft, timeout: Number(event.target.value) })}
            />
          </Field>
          {draft.kind === 'generation' && draft.transport === 'gateway' && (
            <>
              <Fine>{m.vision.gatewayNote}</Fine>
              <Fine>{m.pricing.gatewayNote}</Fine>
              {draft.id && (draft.inputUsdPerMillion || draft.outputUsdPerMillion) && (
                <Fine>
                  {m.pricing.gateway} · {fill(m.pricing.summary, { input: draft.inputUsdPerMillion || '—', output: draft.outputUsdPerMillion || '—' })}
                </Fine>
              )}
            </>
          )}
        </form>
      )}
    </Modal>
  );
}

/** Making an entry the primary (or, for embedding, starting the rebuild that does). */
export function ActivateDialog({ target, onClose, onConfirm }: { target: { config: ModelConfigView; audience: GenerationAudience } | null; onClose: () => void; onConfirm: (config: ModelConfigView, audience: GenerationAudience) => void }) {
  const { t } = useI18n();
  const m = t.admin.models;
  return (
    <Modal
      open={Boolean(target)}
      onClose={onClose}
      icon="cpu"
      title={target?.config.kind === 'embedding' ? m.reembedTitle : target?.config.kind === 'generation' ? fill(m.activateAudienceTitle, { name: target.config.name, audience: m.audiences[target.audience] }) : fill(m.activateTitle, { name: target?.config.name ?? '' })}
      footer={
        <>
          <Button data-autofocus="" onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button look="primary" onClick={() => target && onConfirm(target.config, target.audience)}>
            {target?.config.kind === 'embedding' ? m.reembed : m.activate}
          </Button>
        </>
      }
    >
      <p>{target?.config.kind === 'embedding' ? fill(m.job.confirmBody, { name: target.config.name }) : target?.config.kind === 'generation' ? fill(m.activateAudienceBody, { audience: m.audiences[target.audience] }) : m.activateBody}</p>
    </Modal>
  );
}

/** Deleting an entry; while a list still uses it, `blocked` says which and the button rests. */
export function DeleteDialog({ target, blocked, deleting, onClose, onConfirm }: { target: Deletable | null; blocked: string | null; deleting: boolean; onClose: () => void; onConfirm: (config: Deletable) => void }) {
  const { t } = useI18n();
  const m = t.admin.models;
  return (
    <Modal
      open={Boolean(target)}
      onClose={onClose}
      icon="trash"
      danger
      title={fill(m.deleteTitle, { name: target?.name ?? '' })}
      footer={
        <>
          <Button data-autofocus="" onClick={onClose}>
            {t.common.actions.cancel}
          </Button>
          <Button look="danger" className="is-solid" busy={deleting} disabled={Boolean(blocked)} onClick={() => target && onConfirm(target)}>
            {m.delete}
          </Button>
        </>
      }
    >
      {target &&
        (blocked ? (
          <Note tone="warn" role="status" avatar={<CI name="alert" />}>
            {blocked}
          </Note>
        ) : (
          <p>{m.deleteBody}</p>
        ))}
    </Modal>
  );
}
