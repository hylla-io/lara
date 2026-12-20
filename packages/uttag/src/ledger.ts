import { resolve } from "node:path";
import { toBase64 } from "./base64.ts";
import type { ModelErrorKind } from "./errors.ts";
import type { Message } from "./types.ts";

/** Why a call failed, as the ledger keeps it: the error's kind, the HTTP status, why the model stopped and its token counts. */
export interface LedgerWhy {
  readonly kind: string;
  readonly status?: number;
  readonly finish?: string;
  readonly completionTokens?: number;
  readonly reasoningTokens?: number;
}

/** One call, as the local ledger keeps it. Prompt content only when asked for. */
export interface LedgerEntry {
  /** Milliseconds since the epoch, from the clock the caller passed in. */
  readonly at: number;
  readonly tag?: string;
  readonly model: string;
  readonly provider?: string;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** The cost the provider reported; absent means the cost is unknown. */
  readonly costUsd?: number;
  /** The caller's guess made before sending, kept so a call of unknown cost still counts against a cap. */
  readonly costEstimateUsd?: number;
  /** Requests this call sent to the provider; 1 when absent. */
  readonly requests?: number;
  /** A failed call only: why it failed, in numbers and names; never content, thinking text or a picture. */
  readonly why?: LedgerWhy;
  /** "embed" for an embedding call; absent for a chat completion. */
  readonly operation?: "embed";
  /** "ok", or the kind of error the call ended with. */
  readonly outcome: "ok" | ModelErrorKind | "error";
  readonly system?: string;
  readonly messages?: readonly LedgerMessage[];
}

export interface LedgerMessage {
  readonly role: Message["role"];
  readonly parts: readonly (
    | { readonly type: "text"; readonly text: string }
    | { readonly type: "image"; readonly mediaType: string; readonly base64: string }
  )[];
}

/** Local bookkeeping of model calls. Nothing here is sent anywhere. */
export interface Ledger {
  /**
   * "memory" for memoryLedger, whose writes cannot fail. withLimits requires an
   * onLedgerError callback for any other ledger.
   */
  readonly kind?: "memory" | "file";
  /**
   * What the ledger records into, when two ledger objects can share it: ledgers with one key share
   * one reservation gate in withLimits, so two wrappers over one file cannot both take its last
   * slot. jsonlLedger sets it from its resolved path; a wrapper passes its inner ledger's key on.
   * A ledger with no key has a gate of its own object.
   */
  readonly key?: string;
  record(entry: LedgerEntry): Promise<void>;
  entries(): Promise<readonly LedgerEntry[]>;
}

export function memoryLedger(): Ledger {
  const list: LedgerEntry[] = [];
  return {
    kind: "memory",
    async record(entry) {
      list.push(entry);
    },
    async entries() {
      return [...list];
    },
  };
}

/** File access for jsonlLedger; tests pass a fake. */
export interface LedgerFile {
  append(path: string, text: string): Promise<void>;
  /** The file's text, or null when it does not exist. */
  read(path: string): Promise<string | null>;
}

export function jsonlLedger(options: { path: string; file?: LedgerFile }): Ledger {
  const file = options.file ?? bunFile;
  return {
    kind: "file",
    key: "file:" + resolve(options.path),
    async record(entry) {
      await file.append(options.path, `${JSON.stringify(entry)}\n`);
    },
    async entries() {
      const text = await file.read(options.path);
      if (text === null) return [];
      return text
        .split("\n")
        .map((line, i) => ({ line, n: i + 1 }))
        .filter(({ line }) => line.trim() !== "")
        .map(({ line, n }) => {
          try {
            return JSON.parse(line) as LedgerEntry;
          } catch {
            // No cause: the parser's message can quote the line, which may hold recorded content.
            throw new Error(`ledger ${options.path} line ${n} is not JSON`);
          }
        });
    },
  };
}

const bunFile: LedgerFile = {
  async append(path, text) {
    const { appendFile } = await import("node:fs/promises");
    await appendFile(path, text, { encoding: "utf8", mode: 0o600 });
  },
  async read(path) {
    const f = Bun.file(path);
    return (await f.exists()) ? f.text() : null;
  },
};

/** Copies messages into ledger form, with images as base64. */
export function ledgerMessages(messages: readonly Message[]): LedgerMessage[] {
  return messages.map((m) => ({
    role: m.role,
    parts: m.parts.map((p) =>
      p.type === "text"
        ? { type: "text" as const, text: p.text }
        : { type: "image" as const, mediaType: p.mediaType, base64: toBase64(p.data) },
    ),
  }));
}

export interface TagTotal {
  /** Requests sent: a call that sent two requests counts two. */
  readonly calls: number;
  readonly inputTokens: number;
  readonly outputTokens: number;
  /** The sum of reported costs only. */
  readonly costUsd: number;
  /** Calls whose cost the provider did not report; costUsd leaves them out. */
  readonly unknownCostCalls: number;
}

/** Spend per tag. Untagged calls are under "". Calls refused by limits are not counted. */
export function totalByTag(entries: readonly LedgerEntry[]): Record<string, TagTotal> {
  const totals: Record<string, TagTotal> = {};
  for (const e of entries) {
    if (e.outcome === "refused-by-limits") continue;
    const key = e.tag ?? "";
    const t = totals[key] ?? { calls: 0, inputTokens: 0, outputTokens: 0, costUsd: 0, unknownCostCalls: 0 };
    totals[key] = {
      calls: t.calls + (e.requests ?? 1),
      inputTokens: t.inputTokens + e.inputTokens,
      outputTokens: t.outputTokens + e.outputTokens,
      costUsd: t.costUsd + (e.costUsd ?? 0),
      unknownCostCalls: t.unknownCostCalls + (e.costUsd === undefined ? 1 : 0),
    };
  }
  return totals;
}
