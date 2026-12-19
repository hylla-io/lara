/**
 * The math door: forwards a page's request to the math service (fundera) on this Mac, with the
 * service's secret from the environment, read at each call. Only the listed operations pass;
 * the body is capped; no answer within the timeout counts as no service. The service counts as
 * ready only after its /health answered 200; that answer is kept for HEALTH_TTL_MS, so the page
 * asking for the config often does not call the service each time.
 */

export const MATH_OPS = ["simplify", "expand", "factor", "diff", "integrate", "solve", "limit", "series", "evaluate", "equal", "check-steps"] as const;
export type MathOp = (typeof MATH_OPS)[number];
export const DEFAULT_MATH_URL = "http://127.0.0.1:8791";
export const SECRET_VARIABLE = "FUNDERA_SECRET";
/** fundera's own body limit. */
export const MAX_MATH_BODY = 256 * 1024;
export const MAX_MATH_REPLY = 4 * 1024 * 1024;
export const MATH_TIMEOUT_MS = 15_000;
export const HEALTH_TIMEOUT_MS = 2_000;
export const HEALTH_TTL_MS = 30_000;

export function isMathOp(op: string): op is MathOp {
  return (MATH_OPS as readonly string[]).includes(op);
}

export type MathAnswer =
  | { readonly kind: "passed"; readonly status: number; readonly body: string }
  | { readonly kind: "no-math"; readonly message: string };

/** Whether the math service has loaded Mathlib once (its /health lean.warm); "off" when it does not say. */
export type LeanWarm = "warming" | "ready" | "failed" | "off";
/** What /api/config says while the service loads Mathlib: the first check would wait for it. */
export const LEAN_WARMING_WORDS = "Lean is warming up";

export interface MathStatus {
  readonly ready: boolean;
  readonly why?: string;
  /** Present when the service is ready and runs Lean. */
  readonly lean?: LeanWarm;
  /** LEAN_WARMING_WORDS while lean is "warming". */
  readonly leanNote?: string;
}

/** The lean.warm of a /health body, or "off" when it names none. */
export function leanWarmOf(body: unknown): LeanWarm {
  const lean = typeof body === "object" && body !== null ? (body as { lean?: unknown }).lean : undefined;
  const warm = typeof lean === "object" && lean !== null ? (lean as { warm?: unknown }).warm : undefined;
  return warm === "warming" || warm === "ready" || warm === "failed" ? warm : "off";
}

/** The Lean routes the server itself calls (never the page): a statement checked, or built from LaTeX by rule. */
export const LEAN_ROUTES = ["check-statement", "skeleton"] as const;
export type LeanRoute = (typeof LEAN_ROUTES)[number];
/** The first Lean check after the service starts takes about 33 s with Mathlib (services/fundera/README.md). */
export const LEAN_TIMEOUT_MS = 120_000;

export interface MathDoor {
  /** Ready only when the secret is set and a health call within HEALTH_TTL_MS succeeded. */
  status(): Promise<MathStatus>;
  call(options: { op: MathOp; body: string }): Promise<MathAnswer>;
  /** POST /lean/<route> with the same secret, address rule and answer checks as call, and LEAN_TIMEOUT_MS. */
  lean(options: { route: LeanRoute; body: string }): Promise<MathAnswer>;
}

export interface MathSetup {
  readonly url: string;
  readonly env: (name: string) => string | undefined;
  /** The network edge. */
  readonly fetch: (url: string, init: RequestInit) => Promise<Response>;
  /** A signal that aborts after ms; tests pass one they abort by hand. */
  readonly timeout: (ms: number) => AbortSignal;
  readonly timeoutMs?: number;
  /** Epoch milliseconds, for the health cache. */
  readonly now: () => number;
}

export function mathDoor(setup: MathSetup): MathDoor {
  const base = setup.url.replace(/\/+$/, "");
  const secret = (): string => setup.env(SECRET_VARIABLE) ?? "";
  let health: { at: number; key: string; answer: Promise<MathStatus> } | null = null;
  const checkHealth = async (key: string): Promise<MathStatus> => {
    try {
      const res = await setup.fetch(base + "/health", {
        method: "GET",
        headers: { "X-Fundera-Secret": key },
        signal: setup.timeout(HEALTH_TIMEOUT_MS),
        redirect: "error",
      });
      if (res.status === 200) {
        const text = await res.text().catch(() => "");
        let body: unknown = null;
        try {
          body = text.length <= MAX_MATH_REPLY ? JSON.parse(text) : null;
        } catch {
          body = null;
        }
        const lean = leanWarmOf(body);
        if (lean === "off") return { ready: true };
        return { ready: true, lean, ...(lean === "warming" ? { leanNote: LEAN_WARMING_WORDS } : {}) };
      }
      await res.body?.cancel();
      if (res.status === 401 || res.status === 403 || res.status === 421) return { ready: false, why: "the math service refused this server; check " + SECRET_VARIABLE };
      return { ready: false, why: "the math service's health check answered " + res.status };
    } catch {
      return { ready: false, why: "the math service did not answer its health check" };
    }
  };
  return {
    async status() {
      const key = secret();
      if (key === "") return { ready: false, why: SECRET_VARIABLE + " is not set in the server's environment" };
      const t = setup.now();
      // A call in flight is shared, so many config requests make one health call.
      if (health === null || health.key !== key || t - health.at >= HEALTH_TTL_MS || t < health.at) health = { at: t, key, answer: checkHealth(key) };
      return health.answer;
    },
    call: ({ op, body }) => post("/" + op, body, setup.timeoutMs ?? MATH_TIMEOUT_MS),
    lean: ({ route, body }) => post("/lean/" + route, body, LEAN_TIMEOUT_MS),
  };

  async function post(path: string, body: string, timeoutMs: number): Promise<MathAnswer> {
    // Function declarations are hoisted, so the door above can use this.
    {
      const key = secret();
      if (key === "") return { kind: "no-math", message: "the math service is not set up: " + SECRET_VARIABLE + " is not set" };
      try {
        const signal = setup.timeout(timeoutMs);
        const res = await setup.fetch(base + path, {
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
    }
  }
}
