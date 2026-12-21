/**
 * The canvas's ink inside Zephium, where the host's log is the source of truth: the page's
 * counterpart of DeviceInk (canvas-device.ts) with no outbox and no /api/ops. Each Board operation
 * becomes log.append entries at once (stroke.add thinned at the settings' level, stroke.hide,
 * stroke.show); the canvas calls (a section, its removal, a result, the view) go to the page's
 * server on the device (applet-api.ts), which writes them to the log too. Reading is the log folded
 * by lara-delat's reducer; what another device wrote arrives when a sync round pulls it.
 *
 * What waits for the Mac is the host's to say (sync.status: pendingEntries, refusedEntries,
 * lastError); appletSyncWords says it in plain words.
 */
import { type Stroke, strokeFromJson } from "linje";
import { foldCanvas, foldStrokes, inkHeldBack, type Json, type LoggedEntry } from "lara-delat";
import type { HeldCount } from "./canvas-transport.ts";
import type { Op, ThinLevel } from "lara-yta";
import type { LocalApi } from "./applet-api.ts";
import type { AppletStatus } from "./applet-boot.ts";
import { isUnreachable } from "./applet-boot.ts";
import { type DeviceCounts, mapAdds, type PullResult } from "./canvas-device.ts";
import type { KeepingDevice } from "./canvas-keeper.ts";
import type { SenderEvents } from "./canvas-sender.ts";
import { type Waiting, waitingOf } from "./canvas-reads.ts";
import type { CanvasCall, KeptView, OutboxEntry } from "./canvas-store.ts";
import { type KnownIds, thinForStore, wireOpsOf } from "./canvas-sync.ts";
import type { LogBoard } from "./log-board.ts";
import type { WireOp } from "./wire.ts";

/** What the page reads of the ink's sending: the same for DeviceInk's OutboxSender and for LogInk. */
export interface InkSending {
  readonly failure: "unreachable" | "full" | null;
  readonly refused: readonly OutboxEntry[];
  wake(): void;
  dismissRefused(): Promise<void>;
}

/** The ink as the page uses it: DeviceInk in a browser, LogInk inside Zephium. */
export interface PageInk extends KeepingDevice {
  readonly page: string;
  readonly counts: DeviceCounts;
  readonly storeFailed: boolean;
  readonly sender: InkSending;
  readonly depth: number;
  open(): Promise<{ visible: Stroke[]; unreadable: number }>;
  has(id: string): boolean;
  queueCanvas(call: Omit<CanvasCall, "op">): Promise<void>;
  /** Whether what was queued under this key is where a request to the Mac will find it; false when the Mac does not answer. */
  canvasSent(key: string): Promise<boolean>;
  /** The note was deleted for good on the Mac: a browser's store takes no more of the Mac's answers (inside ro the board stubs it itself). */
  pageGone?(): void;
  /** The sections with a change not acknowledged yet, by the Mac or, inside Zephium, by the host's log. */
  canvasWaiting(): Waiting[];
  keepView(view: KeptView, send?: boolean): Promise<void>;
  loadView(): Promise<KeptView | null>;
  pull(): Promise<PullResult | null>;
  /** A converted section's ink, for "Show my ink" (it is not loaded with the page): these of its strokes still shown in the log. */
  sectionInk(region: string, ids: readonly string[]): Promise<Stroke[]>;
  forget(ids: readonly string[]): Promise<void>;
  adopt(ops: readonly WireOp[]): Promise<void>;
}

/** The kv key of a page's view on this device. */
export const viewKey = (page: string): string => "lara.view." + page;

/**
 * The sync words in the menu, from the host's status: "all saved", "3 changes wait for the Mac",
 * or what the Mac refused. The state picks the dot: saved, saving, or offline (the Mac not reached).
 */
export function appletSyncWords(s: AppletStatus | null, writing = 0): { state: "saved" | "saving" | "offline"; text: string } {
  const waiting = (s?.pendingEntries ?? 0) + writing;
  const refused = s?.refusedEntries ?? 0;
  const changes = (n: number): string => n + (n === 1 ? " change waits" : " changes wait");
  if (refused > 0) {
    const r = "the Mac refused " + refused + (refused === 1 ? " change; it stays" : " changes; they stay") + " on this device";
    return { state: "offline", text: waiting > refused ? r + "; " + changes(waiting - refused) + " for the Mac" : r };
  }
  if (waiting === 0) return { state: "saved", text: "all saved" };
  return { state: s !== null && isUnreachable(s.lastError) ? "offline" : "saving", text: changes(waiting) + " for the Mac" };
}

/**
 * The line on a first open inside ro while nothing is pulled: "Getting your notebook from the Mac." while a round may
 * bring it; nothing once a round has run, once the notebook holds something, or once the Mac is known away: the
 * notebook works on this device, so only an action that needs the Mac (Convert) says so.
 */
export function firstOpenWords(empty: boolean, s: AppletStatus | null): string | null {
  if (!empty || (s !== null && s.lastSync !== null && s.lastError === null)) return null;
  if (s !== null && isUnreachable(s.lastError)) return null;
  return "Getting your notebook from the Mac.";
}

export interface LogInkOptions {
  readonly page: string;
  readonly board: LogBoard;
  readonly api: LocalApi;
  /** The thinning level the settings name, read at each stroke. */
  readonly level: () => ThinLevel;
  readonly kv: { get(key: string): Promise<unknown>; set(key: string, value: Json): Promise<void> };
  readonly events?: Pick<SenderEvents, "change" | "refused" | "canvasDone">;
  /** The host's sync status, read again after changes are written, so the words count them. */
  readonly readStatus?: () => Promise<AppletStatus>;
}

export class LogInk implements PageInk {
  readonly page: string;
  readonly counts: DeviceCounts = { savedOnDevice: 0, thinned: 0, acked: 0 };
  storeFailed = false;
  readonly #o: LogInkOptions;
  /** The strokes this page shows or hid, by id. */
  readonly #ink = new Map<string, { hidden: boolean }>();
  readonly #known: KnownIds = { has: (id) => this.#ink.has(id) };
  /** Appends go one after another, so the log holds them in the order they were made. */
  #chain: Promise<void> = Promise.resolve();
  #writing = 0;
  /** Stroke ids with a change still being appended: a pull meanwhile reads a log without it, and must not undo it. */
  readonly #pending = new Map<string, number>();
  /** Canvas calls still being written to the log. */
  readonly #calls = new Set<Omit<CanvasCall, "op">>();
  #status: AppletStatus | null = null;
  #refused: OutboxEntry[] = [];
  #refusedKey = -1;
  #unsentView: KeptView | null = null;
  readonly sender: InkSending;

  constructor(options: LogInkOptions) {
    this.#o = options;
    this.page = options.page;
    const self = this;
    this.sender = {
      get failure() {
        return self.#status !== null && isUnreachable(self.#status.lastError) && self.#status.pendingEntries > 0 ? "unreachable" : null;
      },
      get refused() {
        return self.#refused;
      },
      wake: () => undefined,
      dismissRefused: async () => {
        self.#refused = [];
        self.#o.events?.change?.();
      },
    };
  }

  /** The host's last status, from sync.status() or a round's end. */
  noteStatus(s: AppletStatus | null | undefined): void {
    if (!s) return;
    this.#status = s;
    this.counts.acked = Math.max(0, this.counts.savedOnDevice - s.pendingEntries);
    this.#o.events?.change?.();
  }

  #readStatus(): void {
    this.#o.readStatus?.().then(
      (s) => this.noteStatus(s),
      () => undefined,
    );
  }

  get status(): AppletStatus | null {
    return this.#status;
  }

  /** Changes being written to the host now. */
  get depth(): number {
    return this.#writing;
  }

  get waitingToThin(): boolean {
    return false;
  }

  has(id: string): boolean {
    return this.#ink.has(id);
  }

  #ofPage(): LoggedEntry[] {
    return this.#o.board.entries().filter(({ entry }) => {
      const p = entry.payload;
      return typeof p === "object" && p !== null && !Array.isArray(p) && (p as { page?: unknown }).page === this.page;
    });
  }

  /**
   * The strokes converted sections keep out of sight (lara-delat inkKept: the result stands in place of the ink), by
   * stroke id: their section. Left out of the page's load, as the Mac leaves them out; "Show my ink" asks for them.
   */
  #heldOf(entries: readonly LoggedEntry[]): Map<string, string> {
    const out = new Map<string, string>();
    for (const r of foldCanvas(entries, this.page).regions) if (inkHeldBack(r)) for (const id of r.strokeIds) out.set(id, r.id);
    return out;
  }

  /** The held ink of the last load or pull, counted per section. */
  #counts(held: ReadonlyMap<string, string>, strokes: readonly { readonly id: string }[], sizes: (id: string) => number): HeldCount[] {
    const tally = new Map<string, { count: number; bytes: number }>();
    for (const s of strokes) {
      const region = held.get(s.id);
      if (region === undefined) continue;
      const t = tally.get(region) ?? { count: 0, bytes: 0 };
      t.count += 1;
      t.bytes += sizes(s.id);
      tally.set(region, t);
    }
    return [...tally].map(([region, t]) => ({ region, ...t }));
  }

  /** Held ink counted at the last open, for the measures. */
  held: readonly HeldCount[] = [];

  async open(): Promise<{ visible: Stroke[]; unreadable: number }> {
    await this.#o.board.open();
    const entries = this.#ofPage();
    const f = foldStrokes(entries, this.page, (outline) => outline as unknown as { id: string } & Json);
    const held = this.#heldOf(entries);
    const visible: Stroke[] = [];
    let unreadable = f.skipped;
    for (const id of f.hidden) this.#ink.set(id, { hidden: true });
    const byId = new Map(f.strokes.map((s) => [s.id, s]));
    this.held = this.#counts(held, f.strokes, (id) => JSON.stringify(byId.get(id) ?? "").length);
    for (const s of f.strokes) {
      // Kept out of sight: not read, not drawn, not held in the page (only counted).
      if (held.has(s.id)) continue;
      this.#ink.set(s.id, { hidden: false });
      try {
        visible.push(strokeFromJson(s));
      } catch {
        unreadable += 1;
      }
    }
    return { visible, unreadable };
  }

  /** One Board operation, thinned at once, as log entries in order. */
  keepNow(op: Op): Promise<void> {
    const ops = wireOpsOf(mapAdds(op, this.#known, (s) => thinForStore(s, this.#o.level())), this.#known);
    for (const w of ops) {
      if (w.kind === "add") this.#ink.set(w.stroke.id, { hidden: false });
      else for (const id of w.ids) if (this.#ink.has(id)) this.#ink.set(id, { hidden: w.kind === "hide" });
    }
    return this.#write(ops);
  }

  /** Strokes are thinned before they are written: nothing waits. */
  async thinKept(_level: ThinLevel): Promise<void> {}

  async adopt(ops: readonly WireOp[]): Promise<void> {
    await this.#write(ops);
  }

  #write(ops: readonly WireOp[]): Promise<void> {
    if (ops.length === 0) return Promise.resolve();
    this.#writing += ops.length;
    const idsOf = (w: WireOp): readonly string[] => (w.kind === "add" ? [w.stroke.id] : w.ids);
    for (const w of ops) for (const id of idsOf(w)) this.#pending.set(id, (this.#pending.get(id) ?? 0) + 1);
    const run = this.#chain.then(async () => {
      let failed: unknown = null;
      for (const w of ops) {
        try {
          if (w.kind === "add") {
            await this.#o.board.append("stroke.add", { v: 1, page: this.page, stroke: w.stroke as unknown as Json });
            this.counts.savedOnDevice += 1;
          } else await this.#o.board.append(w.kind === "hide" ? "stroke.hide" : "stroke.show", { v: 1, page: this.page, ids: [...w.ids] });
        } catch (e) {
          // One change the host would not keep never stops the ones after it; the keeper counts it.
          failed ??= e;
          this.storeFailed = true;
        } finally {
          this.#writing -= 1;
          for (const id of idsOf(w)) {
            const n = (this.#pending.get(id) ?? 1) - 1;
            if (n <= 0) this.#pending.delete(id);
            else this.#pending.set(id, n);
          }
        }
      }
      this.#o.events?.change?.();
      this.#readStatus();
      if (failed !== null) throw failed;
    });
    this.#chain = run.catch(() => undefined);
    return run;
  }

  /** The page goes away: the view goes into the log, once. Appends already started finish natively. */
  leave(): void {
    const view = this.#unsentView;
    if (view === null) return;
    this.#unsentView = null;
    void this.#o.board.append("canvas.view.set", { v: 1, page: this.page, view: { x: view.x, y: view.y, zoom: view.zoom } }).catch(() => undefined);
  }

  async queueCanvas(call: Omit<CanvasCall, "op">): Promise<void> {
    const entry: OutboxEntry = { page: this.page, op: { op: "canvas", ...call }, key: this.#refusedKey-- };
    let answer: Response | null;
    this.#calls.add(call);
    try {
      answer = await this.#o.api.answer(call.method, call.path, call.body);
    } catch (e) {
      answer = new Response(JSON.stringify({ error: "not-kept", message: (e as Error).message }), { status: 500 });
    }
    if (answer === null) answer = new Response(JSON.stringify({ error: "mac-only", message: "this change needs the Mac" }), { status: 400 });
    const text = await answer.text().catch(() => "");
    this.#calls.delete(call);
    if (answer.ok) {
      this.#o.events?.canvasDone?.(entry, text);
      this.#readStatus();
    } else {
      let reason = "not kept";
      try {
        const m = (JSON.parse(text) as { message?: unknown }).message;
        if (typeof m === "string") reason = m;
      } catch {
        // The status alone, then.
      }
      const marked = { ...entry, refused: reason };
      this.#refused.push(marked);
      this.#o.events?.refused?.([marked]);
    }
    this.#o.events?.change?.();
  }

  /** In the log once queueCanvas resolves; a request that needs it on the Mac syncs first (applet-api.ts syncFirst). */
  async canvasSent(): Promise<boolean> {
    return true;
  }

  canvasWaiting(): Waiting[] {
    return [...this.#calls].flatMap((c) => waitingOf(c) ?? []);
  }

  /** Kept in the host's kv at once; into the log (canvas.view.set) only as the page goes away. */
  async keepView(view: KeptView, send = true): Promise<void> {
    if (send) this.#unsentView = view;
    await this.#o.kv.set(viewKey(this.page), { x: view.x, y: view.y, zoom: view.zoom }).catch(() => undefined);
  }

  async loadView(): Promise<KeptView | null> {
    const v = (await this.#o.kv.get(viewKey(this.page)).catch(() => null)) as Partial<KeptView> | null;
    return v && typeof v.x === "number" && typeof v.y === "number" && typeof v.zoom === "number" ? { x: v.x, y: v.y, zoom: v.zoom } : null;
  }

  /** Reads the log again and says what changed on the page since this page last looked. */
  async pull(): Promise<PullResult | null> {
    try {
      await this.#o.board.refresh();
    } catch {
      return null;
    }
    const entries = this.#ofPage();
    const f = foldStrokes(entries, this.page, (outline) => outline as unknown as { id: string } & Json);
    const held = this.#heldOf(entries);
    const add: Stroke[] = [];
    const show: Stroke[] = [];
    const visible = new Set<string>();
    for (const s of f.strokes) {
      visible.add(s.id);
      // A change of this page still being written: the page already shows it as it will be.
      if (this.#pending.has(s.id)) continue;
      // Kept out of sight by its converted section: neither read nor sent to the page.
      if (held.has(s.id) && !this.#ink.has(s.id)) continue;
      const mine = this.#ink.get(s.id);
      if (mine !== undefined && !mine.hidden) continue;
      let stroke: Stroke;
      try {
        stroke = strokeFromJson(s);
      } catch {
        continue;
      }
      (mine === undefined ? add : show).push(stroke);
      this.#ink.set(s.id, { hidden: false });
    }
    const hide: string[] = [];
    for (const [id, mine] of this.#ink) {
      if (mine.hidden || visible.has(id) || this.#pending.has(id)) continue;
      hide.push(id);
      this.#ink.set(id, { hidden: true });
    }
    return { add, show, hide };
  }

  async sectionInk(_region: string, ids: readonly string[]): Promise<Stroke[]> {
    const want = new Set(ids);
    const out: Stroke[] = [];
    for (const s of foldStrokes(this.#ofPage(), this.page, (outline) => outline as unknown as { id: string } & Json).strokes) {
      if (!want.has(s.id)) continue;
      try {
        out.push(strokeFromJson(s));
        this.#ink.set(s.id, { hidden: false });
      } catch {
        // Unreadable here: left in the log.
      }
    }
    return out;
  }

  /** The log keeps what it holds; with "never-store" the page stops writing ink, and that is all. */
  async forget(ids: readonly string[]): Promise<void> {
    for (const id of ids) this.#ink.delete(id);
  }
}
