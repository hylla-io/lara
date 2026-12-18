/**
 * The math door: forwards a page's request to the math service (fundera) on this Mac, with the
 * service's secret from the environment, read at each call. Only the listed operations pass;
 * the body is capped; no answer within the timeout counts as no service.
 */

export const MATH_OPS = ["simplify", "expand", "factor", "diff", "integrate", "solve", "limit", "series", "evaluate", "equal", "check-steps"] as const;
export type MathOp = (typeof MATH_OPS)[number];
export const DEFAULT_MATH_URL = "http://127.0.0.1:8791";
export const SECRET_VARIABLE = "FUNDERA_SECRET";
/** fundera's own body limit. */
export const MAX_MATH_BODY = 256 * 1024;
export const MAX_MATH_REPLY = 4 * 1024 * 1024;
export const MATH_TIMEOUT_MS = 15_000;

export function isMathOp(op: string): op is MathOp {
  return (MATH_OPS as readonly string[]).includes(op);
}

export type MathAnswer =
  | { readonly kind: "passed"; readonly status: number; readonly body: string }
  | { readonly kind: "no-math"; readonly message: string };

export interface MathDoor {
  status(): { ready: boolean; why?: string };
  call(options: { op: MathOp; body: string }): Promise<MathAnswer>;
}

export interface MathSetup {
  readonly url: string;
  readonly env: (name: string) => string | undefined;
  /** The network edge. */
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** A signal that aborts after ms; tests pass one they abort by hand. */
  readonly timeout: (ms: number) => AbortSignal;
  readonly timeoutMs?: number;
}

export function mathDoor(setup: MathSetup): MathDoor {
  const base = setup.url.replace(/\/+$/, "");
  const secret = (): string => setup.env(SECRET_VARIABLE) ?? "";
  return {
    status: () => (secret() === "" ? { ready: false, why: SECRET_VARIABLE + " is not set in the server's environment" } : { ready: true }),
    async call({ op, body }) {
      const key = secret();
      if (key === "") return { kind: "no-math", message: "the math service is not set up: " + SECRET_VARIABLE + " is not set" };
      try {
        const signal = setup.timeout(setup.timeoutMs ?? MATH_TIMEOUT_MS);
        const res = await setup.fetch(base + "/" + op, {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-Fundera-Secret": key },
          body,
          signal,
          redirect: "error",
        });
        const text = await res.text();
        if (text.length > MAX_MATH_REPLY) return { kind: "no-math", message: "the math service's answer is too large" };
        // A refused secret or Host is this server's setup, not the page's request.
        if (res.status === 401 || res.status === 403 || res.status === 421) return { kind: "no-math", message: "the math service refused this server; check " + SECRET_VARIABLE };
        try {
          JSON.parse(text);
        } catch {
          return { kind: "no-math", message: "the math service's answer is not JSON" };
        }
        return { kind: "passed", status: res.status, body: text };
      } catch {
        return { kind: "no-math", message: "the math service did not answer" };
      }
    },
  };
}
