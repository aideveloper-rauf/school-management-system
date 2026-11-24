import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import type { AiProvider, CurriculumPrompt, QuestionDraft } from './ai.js';

/**
 * Claude provider for AI drafting (ADR 0006). Created only when FEATURE_AI=true and ANTHROPIC_API_KEY is set, and used
 * only when the school has opted in (see lib/ai.ts). It receives curriculum fields only — subject, grade, learning
 * outcome, difficulty, language, count — never student data. Output is validated twice: by the structured-output schema
 * here and again by `cleanDrafts` before a teacher sees it.
 */
export const CLAUDE_MODEL = 'claude-opus-5-5';

const DraftsSchema = z.object({
  questions: z.array(
    z.object({
      kind: z.enum(['mcq', 'short', 'essay']),
      stem: z.string(),
      options: z.array(z.object({ text: z.string(), correct: z.boolean() })).nullable(),
      answer: z.string().nullable(),
      marks: z.number(),
    }),
  ),
});

const LANGUAGE_NAMES: Record<CurriculumPrompt['language'], string> = { en: 'English', si: 'Sinhala', ta: 'Tamil' };

const SYSTEM = `You help teachers in Sri Lankan schools draft practice questions for a learning outcome.
Write questions a teacher could use in class as they are, after review.
- Match the grade level and the requested difficulty; vary the questions rather than repeating one idea.
- "mcq": 3 to 5 options with exactly one correct option; plausible distractors. "short": a one- or two-sentence answer.
  "essay": an open question; put a brief marking guide in "answer".
- Give a model answer or marking guide in "answer" for every question, and a sensible mark value.
- Write every question, option and answer in the requested language.
- Use only general curriculum content. Never invent or include names of real students, staff or schools.`;

export class ClaudeProvider implements AiProvider {
  readonly name = 'claude';
  private readonly client: Anthropic;

  constructor(apiKey: string, client?: Anthropic) {
    // 60 s per attempt; the SDK retries 408/409/429/5xx and connection errors twice.
    this.client = client ?? new Anthropic({ apiKey, timeout: 60_000, maxRetries: 2 });
  }

  async draftQuestions(input: CurriculumPrompt): Promise<QuestionDraft[]> {
    const response = await this.client.beta.messages.parse({
      model: CLAUDE_MODEL,
      max_tokens: 16_000,
      // If a safety classifier declines, the API retries the same request on a suitable model.
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [
        {
          role: 'user',
          content: [
            `Subject: ${input.subject}`,
            `Grade: ${input.grade ?? 'not specified'}`,
            `Learning outcome: ${input.outcome}`,
            `Difficulty: ${input.difficulty}`,
            `Language: ${LANGUAGE_NAMES[input.language]}`,
            `Number of questions: ${input.count}`,
          ].join('\n'),
        },
      ],
      output_config: { effort: 'medium', format: betaZodOutputFormat(DraftsSchema) },
    });
    if (response.stop_reason === 'refusal') throw new Error('The AI provider declined this request.');
    if (!response.parsed_output) throw new Error('The AI provider returned no usable drafts.');
    return response.parsed_output.questions;
  }
}
