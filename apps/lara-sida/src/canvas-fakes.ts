/**
 * Hand-written fakes for the device ink tests: a clock that moves only when told, and a server
 * that keeps strokes in memory and answers POST /api/ops and GET /api/strokes as the contract
 * says. No network, no real clock.
 */
import { strokeFromJson, strokeToJson, type StrokeJson } from "linje";
import type { CanvasAnswer, OpResult, PostAnswer, SenderClock } from "./canvas-sender.ts";
import type { CanvasCall, StrokeOp } from "./canvas-store.ts";
import type { PullAnswer, SyncTransport } from "./canvas-transport.ts";

export class FakeClock implements SenderClock {
  #now = 0;
  #next = 1;
  readonly #timers = new Map<number, { at: number; fn: () => void }>();

  now(): number {
    return this.#now;
  }

  later(fn: () => void, ms: number): number {
    const id = this.#next++;
    this.#timers.set(id, { at: this.#now + ms, fn });
    return id;
  }

  cancel(handle: number): void {
    this.#timers.delete(handle);
  }

  /** The waits still set, in ms from now. */
  get waits(): number[] {
    return [...this.#timers.values()].map((t) => t.at - this.#now);
  }

  /** Moves time on, running each timer that falls due, then lets the promises settle. */
  async advance(ms: number): Promise<void> {
    const until = this.#now + ms;
    for (;;) {
      const due = [...this.#timers.entries()].filter(([, t]) => t.at <= until).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      this.#timers.delete(due[0]);
      this.#now = due[1].at;
      due[1].fn();
      await settle();
    }
    this.#now = until;
    await settle();
  }
}

/** Lets every queued promise run. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 20; i++) await Promise.resolve();
}

/** A server in memory. `down` makes it unreachable; `answer` can stand in for one batch's reply. */
export class FakeServer implements SyncTransport {
  down = false;
  /** Replies to give before the real ones, one per batch. */
  readonly scripted: PostAnswer[] = [];
  readonly strokes = new Map<string, StrokeJson>();
  readonly hidden = new Set<string>();
  /** Each batch as it came: its page and its ops. */
  readonly batches: { page: string; ops: StrokeOp[] }[] = [];
  /** Canvas calls as they came, in order. */
  readonly calls: CanvasCall[] = [];
  /** Replies to give canvas calls before the plain "ok", one per call. */
  readonly scriptedCalls: CanvasAnswer[] = [];
  /** Bodies sent with keepalive as the page went away. */
  readonly keepalives: { method: string; path: string; body: string }[] = [];
  readonly log: { id: string; kind: "add" | "hide" | "show" }[] = [];
  pulls = 0;

  async postOps(page: string, body: string): Promise<PostAnswer> {
    if (this.down) return { kind: "unreachable" };
    const parsed = JSON.parse(body) as { page: string; ops: StrokeOp[] };
    this.batches.push({ page, ops: parsed.ops });
    const scripted = this.scripted.shift();
    if (scripted) return scripted;
    const results: OpResult[] = parsed.ops.map((op) => {
      if (op.op === "add") {
        const id = op.stroke.id;
        const again = JSON.stringify(strokeToJson(strokeFromJson(op.stroke)));
        const had = this.strokes.get(id);
        if (had) return JSON.stringify(had) === again ? { id, ok: true, already: true } : { id, ok: false, error: "conflict", message: "another stroke has this id" };
        this.strokes.set(id, JSON.parse(again) as StrokeJson);
        this.log.push({ id, kind: "add" });
        return { id, ok: true };
      }
      if (op.op === "hide") this.hidden.add(op.id);
      else this.hidden.delete(op.id);
      this.log.push({ id: op.id, kind: op.op });
      return { id: op.id, ok: true };
    });
    return { kind: "results", results };
  }

  async canvasCall(call: CanvasCall): Promise<CanvasAnswer> {
    if (this.down) return { kind: "unreachable" };
    this.calls.push(call);
    return this.scriptedCalls.shift() ?? { kind: "ok", body: call.body ?? "" };
  }

  keepalive(method: "POST" | "PUT", path: string, body: string): void {
    this.keepalives.push({ method, path, body });
  }

  /** Sections holding their ink out of the page's load, by section id: their stroke ids (the Mac's held=count). */
  readonly held = new Map<string, readonly string[]>();
  /** Section ink asked for, by section id, in order. */
  readonly sectionAsks: string[] = [];

  async sectionInk(_page: string, region: string): Promise<readonly unknown[] | null> {
    this.sectionAsks.push(region);
    if (this.down) return null;
    return (this.held.get(region) ?? []).filter((id) => this.strokes.has(id) && !this.hidden.has(id)).map((id) => this.strokes.get(id)!);
  }

  async pullStrokes(_page: string, since: string | null): Promise<PullAnswer> {
    this.pulls += 1;
    if (this.down) return { kind: "unreachable" };
    const from = since === null ? 0 : Number(since.slice(2));
    if (!Number.isInteger(from) || from > this.log.length) return { kind: "bad-cursor" };
    const later = this.log.slice(from);
    const ids = since === null ? [...this.strokes.keys()] : [...new Set(later.filter((e) => e.kind !== "hide").map((e) => e.id))];
    const hiddenIds = since === null ? [...this.hidden] : [...new Set(later.filter((e) => e.kind === "hide").map((e) => e.id))];
    return {
      kind: "ok",
      strokes: ids.filter((id) => this.strokes.has(id) && !this.hidden.has(id) && ![...this.held.values()].some((h) => h.includes(id))).map((id) => this.strokes.get(id)!),
      hidden: hiddenIds.filter((id) => this.hidden.has(id)),
      cursor: "1." + this.log.length,
      ...(this.held.size > 0 ? { held: [...this.held].map(([region, ids]) => ({ region, count: ids.length, bytes: ids.length * 100 })) } : {}),
    };
  }

  /** The visible strokes, as a page reload would count them. */
  get visible(): number {
    return [...this.strokes.keys()].filter((id) => !this.hidden.has(id)).length;
  }
}
