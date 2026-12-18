import type { Model as UttagModel } from 'uttag';
import type { FormId } from './forms.ts';
import type { Model } from './runner.ts';

/** The one line of role every form gets before its primer. */
export const ROLE_LINE = 'You write and edit documents in the form described below. Reply with the answer only, no explanation.';

/** The whole system text of a cold call: the role line and the form's primer, nothing else. */
export const systemFor = (primer: string): string => `${ROLE_LINE}\n\n${primer}`;

/** The ledger tag of a call, so spend can be read per form. */
export const tagFor = (form: FormId): string => `former:${form}`;

/**
 * Turns a uttag Model into the runner's model. Each call is cold: the primer goes as the
 * system text, the request as the one user message, and token counts come from the
 * provider's usage.
 */
export function fromUttag(name: string, model: UttagModel): Model {
  return {
    name,
    async call(_prompt, parts) {
      const response = await model.complete({
        system: systemFor(parts.system),
        messages: [{ role: 'user', parts: [{ type: 'text', text: parts.user }] }],
        tag: tagFor(parts.form),
      });
      return { text: response.text, inputTokens: response.usage.inputTokens, outputTokens: response.usage.outputTokens };
    },
  };
}
