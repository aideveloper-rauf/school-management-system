import { describe, expect, it } from 'vitest';
import type Anthropic from '@anthropic-ai/sdk';
import { CLAUDE_MODEL, ClaudeProvider } from './ai-claude.js';
import { createAiProvider } from './ai.js';

/** Stub client: records the request and returns a canned response. No network. */
function stub(response: Record<string, unknown>) {
  const calls: Array<Record<string, unknown>> = [];
  const client = { beta: { messages: { parse: async (p: Record<string, unknown>) => (calls.push(p), response) } } };
  return { calls, client: client as unknown as Anthropic };
}

const prompt = {
  subject: 'Science',
  grade: 'Grade 7',
  outcome: 'Explain how plants make food',
  difficulty: 'easy' as const,
  language: 'en' as const,
  count: 2,
};

describe('Claude provider (ADR 0006)', () => {
  it('is created only when FEATURE_AI is on AND a key is set', () => {
    expect(createAiProvider({ FEATURE_AI: false, ANTHROPIC_API_KEY: 'k' })).toBeNull();
    expect(createAiProvider({ FEATURE_AI: true, ANTHROPIC_API_KEY: '' })).toBeNull();
    expect(createAiProvider({ FEATURE_AI: true, ANTHROPIC_API_KEY: 'k' })?.name).toBe('claude');
  });

  it('sends only curriculum fields and returns the parsed drafts', async () => {
    const questions = [{ kind: 'short', stem: 'What is photosynthesis?', options: null, answer: 'Plants make food…', marks: 2 }];
    const { calls, client } = stub({ stop_reason: 'end_turn', parsed_output: { questions } });
    const drafts = await new ClaudeProvider('k', client).draftQuestions(prompt);
    expect(drafts).toEqual(questions);
    expect(calls).toHaveLength(1);
    const req = calls[0]!;
    expect(req.model).toBe(CLAUDE_MODEL);
    expect(req.fallbacks).toBe('default');
    const sent = JSON.stringify(req.messages);
    for (const v of ['Science', 'Grade 7', 'Explain how plants make food', 'easy', 'English', '2']) expect(sent).toContain(v);
    // Exactly the six curriculum lines — nothing else is added to the user message.
    expect((req.messages as Array<{ content: string }>)[0]!.content.split('\n')).toHaveLength(6);
  });

  it('fails cleanly on a refusal or unparseable output (the route maps this to errors.aiUnavailable)', async () => {
    await expect(
      new ClaudeProvider('k', stub({ stop_reason: 'refusal', parsed_output: null }).client).draftQuestions(prompt),
    ).rejects.toThrow(/declined/);
    await expect(
      new ClaudeProvider('k', stub({ stop_reason: 'max_tokens', parsed_output: null }).client).draftQuestions(prompt),
    ).rejects.toThrow(/no usable drafts/);
  });
});
