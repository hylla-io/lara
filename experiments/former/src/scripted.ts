// Scripted fake models behind the uttag interface, for dry runs: no network, no real model.
import type { Model as UttagModel, Request, Response } from 'uttag';
import { scriptedAnswer } from './testing.ts';
import type { Task } from './tasks.ts';

/** All the text of a request: system and messages, in order. */
export function requestText(request: Request): string {
  const parts = request.messages.flatMap((m) => m.parts.map((p) => (p.type === 'text' ? p.text : '')));
  return [request.system ?? '', ...parts].join('\n');
}

/** A uttag Model that answers from the script and counts tokens as characters / 4. */
export function scriptedUttagModel(kind: 'perfect' | 'mistakes', tasks: readonly Task[]): UttagModel {
  const id = `scripted:${kind}`;
  return {
    id,
    async complete(request): Promise<Response> {
      const prompt = requestText(request);
      const text = scriptedAnswer(kind, prompt, tasks);
      return {
        text,
        usage: { inputTokens: Math.ceil(prompt.length / 4), outputTokens: Math.ceil(text.length / 4), costUsd: 0 },
        model: id,
        provider: 'scripted',
      };
    },
  };
}
