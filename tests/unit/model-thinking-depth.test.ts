/**
 * What an OpenAI-compatible request says about thinking: MiniMax's models
 * that always think are asked for the least (their default is `max`, and it
 * used up the output cap); no other model is sent the field.
 */
import { generateText, streamText } from 'ai';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const bodies = vi.hoisted((): Record<string, unknown>[] => []);

vi.mock('@/lib/infra/db', () => ({ db: () => { throw new Error('no database in this test'); }, schema: {} }));
vi.mock('@/lib/infra/ai/usage', () => ({ loggedLanguageModel: (model: unknown) => model, recordModelCall: () => undefined }));
vi.mock('@/lib/infra/connectors/address', () => ({
  modelFetch: async (_url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as Record<string, unknown>;
    bodies.push(body);
    const base = { id: 'x', created: 1, model: body.model };
    if (body.stream) {
      const chunk = { ...base, object: 'chat.completion.chunk', choices: [{ index: 0, delta: { role: 'assistant', content: 'Yes.' }, finish_reason: 'stop' }] };
      return new Response(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`, { headers: { 'content-type': 'text/event-stream' } });
    }
    return Response.json({ ...base, object: 'chat.completion', choices: [{ index: 0, message: { role: 'assistant', content: 'Yes.' }, finish_reason: 'stop' }] });
  },
}));

const { languageModel } = await import('@/lib/infra/ai/models');

const modelNamed = (model: string) =>
  languageModel({ kind: 'generation', configId: null, name: model, transport: 'openai_compatible', baseUrl: 'https://models.example/v1', model, apiKey: 'test', timeoutMs: 30_000, source: 'console' });

describe('thinking depth on OpenAI-compatible endpoints', () => {
  beforeEach(() => { bodies.length = 0; });

  it.each(['MiniMax-M3.1-Flash', 'MiniMax-M4'])('asks %s for the least, streamed or not', async (model) => {
    expect((await generateText({ model: modelNamed(model), prompt: 'Well?', maxOutputTokens: 50 })).text).toBe('Yes.');
    expect(await streamText({ model: modelNamed(model), prompt: 'Well?' }).text).toBe('Yes.');
    expect(bodies.map((body) => body.reasoning_effort)).toEqual(['low', 'low']);
    expect(bodies[0]).toMatchObject({ model, max_tokens: 50 });
  });

  it.each(['agnes-3.0-flash', 'MiniMax-M3'])('says nothing about it to %s', async (model) => {
    await generateText({ model: modelNamed(model), prompt: 'Well?' });
    expect(bodies[0]).not.toHaveProperty('reasoning_effort');
  });
});
